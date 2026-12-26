// How many workers of one kind of work fit the machine that a command runs on. The same command on a small machine
// and on a large one starts another number of them, by one formula, so no command has a number written in it:
//
//     workers = max(1, min(cost.max, floor(cpus ÷ cost.cpu), floor((memory − reserve) ÷ cost.memory)))
//
// A command declares what one worker costs (costs.ts holds the kinds that the platform knows), and the machine is
// read here. When not even one worker fits in the memory, the command stops with one line before it starts: the other
// way to learn it is the kernel that kills the job half way.
//
// The model is the one of Bazel, smaller: "Bazel will limit concurrently running actions based on the available
// resources and the resources required" (--local_resources,
// https://bazel.build/reference/command-line-reference#flag--local_resources). `max` is what Ninja calls the depth of
// a pool: "a finite number of concurrent jobs which is more tightly restricted than the default parallelism"
// (https://ninja-build.org/manual.html#ref_pool).
//
// What it does not do: two commands that run side by side each take the whole machine. The day one command starts
// others that start workers, the way to share one count is the jobserver of GNU make, which exists "to control the
// number of active jobs across recursive invocations"
// (https://www.gnu.org/software/make/manual/html_node/Job-Slots.html), and not a way of our own.
import { existsSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { Failure } from "../lib/task.ts";

/** What one worker of a kind of work takes while it runs. */
export interface Cost {
    /** CPUs: 1 for a process that computes, less for one that mostly waits. */
    cpu: number;
    /** Memory at its peak, in MiB. */
    memory: number;
    /** The most workers that are of use, on any machine. No limit when it is not there. */
    max?: number;
}

/** What a machine has to give, now. */
export interface Machine {
    /** The CPUs that this process may use. */
    cpus: number;
    /** The memory that can be taken without swapping, in MiB, before the reserve. */
    memory: number;
}

/** Where Linux says the memory of a machine and the limits of the group that a process is in. */
export interface MachineFiles {
    /** /proc/meminfo. */
    meminfo: string;
    /** /proc/self/cgroup: the groups that this process is in. */
    cgroup: string;
    /** /sys/fs/cgroup: where the groups are. */
    cgroups: string;
}

const linux: MachineFiles = { meminfo: "/proc/meminfo", cgroup: "/proc/self/cgroup", cgroups: "/sys/fs/cgroup" };

const MiB = 1024 * 1024;

/**
 * The memory that work does not get, in MiB: 512 for the system and the runner of the job, and a tenth for the files
 * that the kernel keeps in memory and for what a worker takes beyond its estimate.
 */
export function reserve(memory: number): number {
    return 512 + memory / 10;
}

/** The memory that the workers share, in MiB. */
export function forWork({ memory }: Machine): number {
    return Math.max(0, Math.floor(memory - reserve(memory)));
}

/**
 * The workers of one kind that fit the machine: never fewer than 1. `kind` names the work in the failure.
 * It fails when the memory has no room for one: starting it would be a job that the kernel kills.
 */
export function workers(machine: Machine, cost: Cost, kind: string): number {
    for (const name of ["cpu", "memory", "max"] as const) {
        const value = cost[name];
        if (value !== undefined && !(value > 0)) throw new Failure(`The cost of ${kind} has ${name} ${value}: write a number above 0`);
    }
    const room = forWork(machine);
    if (room < cost.memory) {
        throw new Failure(`This machine has ${room} MiB for work (${Math.floor(machine.memory)} MiB free, less the reserve of 512 MiB and a tenth), and one worker of ${kind} needs ${cost.memory} MiB: free some memory, or run it on a larger machine`);
    }
    return Math.max(1, Math.floor(Math.min(cost.max ?? Infinity, machine.cpus / cost.cpu, room / cost.memory)));
}

/**
 * The cost of a command that declares none, such as the command of a repository that does not follow this
 * convention: one worker, which is taken to need 4 GiB. So it never runs beside itself.
 */
export const undeclared: Required<Cost> = { cpu: 1, memory: 4096, max: 1 };

/**
 * The workers of a command that declares no cost: always 1, and never a failure, since nothing here knows what the
 * command needs and it may well fit. On a machine with less than `undeclared.memory` for work (less than 5120 MiB
 * free, with the reserve) it comes with a line to show, which says so and how to declare the cost.
 */
export function workersUndeclared(machine: Machine): { workers: 1; warning?: string } {
    const room = forWork(machine);
    if (room >= undeclared.memory) return { workers: 1 };
    return { workers: 1, warning: `Nothing says what one worker of this command costs, so it runs with one, which is taken to need ${undeclared.memory} MiB, and this machine has ${room} MiB for work: it may run out of memory. Declare the cost: \`mise run workers <kind>\`, or \`mise run workers --cpu <n> --memory <MiB>\`` };
}

/** A pretended machine, as the variable MACHINE says it: `4x3500` is 4 CPUs and 3500 MiB free. */
export function pretended(text: string): Machine {
    const [, cpus, memory] = /^([1-9]\d*)x([1-9]\d*)$/.exec(text) ?? [];
    if (cpus === undefined || memory === undefined) throw new Failure(`MACHINE is "${text}": write the CPUs and the MiB of free memory of the machine to pretend, as in MACHINE=4x3500, or take the variable away to read this machine`);
    return { cpus: Number(cpus), memory: Number(memory) };
}

/** The folders of the groups that this process is in, from its own up to the root, each with the file of its limit. */
function limitFiles({ cgroup, cgroups }: MachineFiles): string[] {
    if (!existsSync(cgroup)) return [];
    const files: string[] = [];
    for (const line of readFileSync(cgroup, "utf8").split("\n")) {
        // Version 2 has one line, `0::/a/b`. Version 1 has a line for each controller: `5:memory:/a/b`.
        const [id, controllers, ...rest] = line.split(":");
        if (id === undefined || controllers === undefined) continue;
        const two = id === "0" && controllers === "";
        if (!two && !controllers.split(",").includes("memory")) continue;
        const root = two ? cgroups : join(cgroups, "memory");
        const name = two ? "memory.max" : "memory.limit_in_bytes";
        // A limit holds for every group below it, so each folder up to the root is read. Inside a container the
        // path may be one of the host: the root is then the group of the container.
        for (let folder = join(root, rest.join(":")); folder.startsWith(root); folder = dirname(folder)) {
            files.push(join(folder, name));
            if (folder === root) break;
        }
    }
    return files;
}

/**
 * The memory that can be taken now, in MiB: `MemAvailable` of the machine ("an estimate of how much memory is
 * available for starting new applications, without swapping", https://docs.kernel.org/filesystems/proc.html), and no
 * more than the limit of a group that this process is in (`memory.max`, "memory usage hard limit",
 * https://docs.kernel.org/admin-guide/cgroup-v2.html; `memory.limit_in_bytes` in version 1). What the group uses
 * already is not taken away: part of it is files that the kernel gives back, and the reserve is there for the rest.
 */
export function freeMemory(files: MachineFiles = linux): number {
    const how = "say the machine yourself, as in MACHINE=4x3500, which is 4 CPUs and 3500 MiB free";
    if (!existsSync(files.meminfo)) throw new Failure(`${files.meminfo} is not there, so the free memory of this machine is not known: ${how}`);
    const available = /^MemAvailable:\s+(\d+) kB$/m.exec(readFileSync(files.meminfo, "utf8"))?.[1];
    if (available === undefined) throw new Failure(`${files.meminfo} has no line MemAvailable, so the free memory of this machine is not known: ${how}`);
    let memory = Number(available) / 1024;
    for (const file of limitFiles(files)) {
        if (!existsSync(file)) continue;
        const limit = readFileSync(file, "utf8").trim();
        if (limit === "max") continue;
        if (!/^\d+$/.test(limit)) throw new Failure(`${file} holds "${limit}", which is no limit of memory: ${how}`);
        memory = Math.min(memory, Number(limit) / MiB);
    }
    return Math.floor(memory);
}

/**
 * The machine that this process runs on, or the one that MACHINE pretends.
 *
 * The CPUs are those that Node counts, which is right already and is not done again here: the CPUs that the process
 * may be scheduled on, and no more than the quota of its group, `cpu.max` in version 2 and `cpu.cfs_quota_us` in
 * version 1, rounded down ("an estimate of the default amount of parallelism a program should use",
 * https://nodejs.org/api/os.html#osavailableparallelism; `uv_available_parallelism` in src/unix/core.c of libuv,
 * read 2026-12-24).
 */
export function machine(env: NodeJS.ProcessEnv = process.env, files: MachineFiles = linux, cpus: () => number = availableParallelism): Machine {
    if (env.MACHINE !== undefined && env.MACHINE !== "") return pretended(env.MACHINE);
    return { cpus: cpus(), memory: freeMemory(files) };
}
