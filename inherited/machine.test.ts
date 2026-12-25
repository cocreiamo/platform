import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";
import { fakeMachine } from "./fake-machine.ts";
import { forWork, freeMemory, machine, pretended, reserve, undeclared, workers, workersUndeclared, type Cost, type Machine } from "./machine.ts";
import { Failure } from "../lib/task.ts";

const cpus = (count: number) => () => count;
const read = (files: ReturnType<typeof fakeMachine>, count = 4): Machine => machine({}, files, cpus(count));

test("the reserve is 512 MiB and a tenth, and the workers share the rest", () => {
    assert.equal(reserve(3500), 862);
    assert.deepEqual([3500, 7000, 16000].map((memory) => forWork({ cpus: 4, memory })), [2638, 5788, 13888]);
    assert.equal(forWork({ cpus: 4, memory: 300 }), 0);
});

test("the formula: the smallest of what the CPUs hold, what the memory holds and the most that are of use", () => {
    const cost: Cost = { cpu: 1, memory: 500 };
    const table: [machine: string, cost: Cost, workers: number][] = [
        // The CPUs decide.
        ["2x7000", cost, 2],
        ["4x7000", cost, 4],
        ["16x16000", cost, 16],
        // The memory decides: 2638 MiB hold 5 workers of 500 MiB, 5788 MiB hold 11.
        ["4x3500", cost, 4],
        ["16x3500", cost, 5],
        ["16x7000", cost, 11],
        // The most decides.
        ["16x16000", { ...cost, max: 3 }, 3],
        ["2x16000", { ...cost, max: 3 }, 2],
        // A worker that mostly waits takes a part of a CPU; one that takes several leaves a small machine with one.
        ["4x16000", { cpu: 0.5, memory: 100 }, 8],
        ["4x16000", { cpu: 3, memory: 100 }, 1],
        ["1x16000", { cpu: 2, memory: 100 }, 1],
        // Exactly one fits: 0.9 × 1125 − 512 = 500.5.
        ["4x1125", cost, 1],
    ];
    for (const [name, each, expected] of table) assert.equal(workers(pretended(name), each, "a test"), expected, name);
});

test("when the memory has no room for one worker, one line says what the machine has and what the worker needs", () => {
    assert.throws(() => workers(pretended("4x1100"), { cpu: 1, memory: 500 }, "node-test"), (error: Error) => {
        assert.ok(error instanceof Failure);
        assert.equal(error.message, "This machine has 478 MiB for work (1100 MiB free, less the reserve of 512 MiB and a tenth), and one worker of node-test needs 500 MiB: free some memory, or run it on a larger machine");
        return true;
    });
    assert.throws(() => workers(pretended("16x400"), { cpu: 1, memory: 1 }, "small"), /has 0 MiB for work/);
});

test("a cost that is no cost is refused: it would divide by nothing", () => {
    assert.throws(() => workers(pretended("4x3500"), { cpu: 0, memory: 500 }, "wrong"), /The cost of wrong has cpu 0: write a number above 0/);
    assert.throws(() => workers(pretended("4x3500"), { cpu: 1, memory: Number.NaN }, "wrong"), /has memory NaN/);
    assert.throws(() => workers(pretended("4x3500"), { cpu: 1, memory: 500, max: 0 }, "wrong"), /has max 0/);
});

test("a command that declares no cost gets one worker on every machine, and never a failure", () => {
    assert.deepEqual(undeclared, { cpu: 1, memory: 4096, max: 1 });
    // 16000 and 5120 MiB free leave 4096 MiB or more for work: nothing to say.
    assert.deepEqual(workersUndeclared(pretended("16x16000")), { workers: 1 });
    assert.deepEqual(workersUndeclared(pretended("2x5120")), { workers: 1 });
    // Below that it still runs, with a line that says so.
    for (const small of ["2x5119", "4x3500", "1x200"]) {
        const { workers: count, warning } = workersUndeclared(pretended(small));
        assert.equal(count, 1, small);
        assert.match(warning ?? "", /^Nothing says what one worker of this command costs, so it runs with one, which is taken to need 4096 MiB, and this machine has \d+ MiB for work: it may run out of memory\. Declare the cost: `mise run workers <kind>`, or `mise run workers --cpu <n> --memory <MiB>`$/, small);
    }
    assert.match(workersUndeclared(pretended("4x3500")).warning!, /has 2638 MiB for work/);
});

test("MACHINE pretends a machine, as CPUs x MiB free, and anything else is refused", () => {
    assert.deepEqual(pretended("4x3500"), { cpus: 4, memory: 3500 });
    for (const wrong of ["4", "4x", "x3500", "0x3500", "4x0", "4 x 3500", "4x3.5", "4x3500MiB", "four"]) {
        assert.throws(() => pretended(wrong), (error: Error) => error instanceof Failure && error.message.startsWith(`MACHINE is "${wrong}": write the CPUs and the MiB of free memory`), wrong);
    }
    // It is read before any file, so a computer can run a change as a small machine would.
    const nowhere = { meminfo: "/nowhere/meminfo", cgroup: "/nowhere/cgroup", cgroups: "/nowhere" };
    assert.deepEqual(machine({ MACHINE: "4x3500" }, nowhere, cpus(16)), { cpus: 4, memory: 3500 });
    assert.throws(() => machine({ MACHINE: "small" }, nowhere, cpus(16)), /MACHINE is "small"/);
});

test("the free memory is MemAvailable of the machine, for 4, 8 and 16 GB, with 2, 4 and 16 CPUs", () => {
    for (const free of [3500, 7000, 16000]) {
        for (const count of [2, 4, 16]) assert.deepEqual(read(fakeMachine({ free }), count), { cpus: count, memory: free }, `${count}x${free}`);
    }
    // An empty MACHINE is no MACHINE.
    assert.deepEqual(machine({ MACHINE: "" }, fakeMachine({ free: 3500 }), cpus(2)), { cpus: 2, memory: 3500 });
});

test("a limit of the group of the process caps the free memory, in a container and in a group of the machine", () => {
    // A container sees its own group as the root.
    assert.equal(freeMemory(fakeMachine({ free: 16000, limits: { "/": 4096 } })), 4096);
    // On the machine itself the group is some folders down, and the limit is on any of them.
    assert.equal(freeMemory(fakeMachine({ free: 16000, group: "/system.slice/runner.service", limits: { "/system.slice/runner.service": 8192 } })), 8192);
    assert.equal(freeMemory(fakeMachine({ free: 16000, group: "/system.slice/runner.service", limits: { "/system.slice": 2048 } })), 2048);
    assert.equal(freeMemory(fakeMachine({ free: 16000, group: "/a/b/c", limits: { "/a": 8192, "/a/b": 4096, "/a/b/c": 6000 } })), 4096);
    // The limit of a group that the process is not in does not count.
    assert.equal(freeMemory(fakeMachine({ free: 16000, group: "/a/b", limits: { "/other": 1024 } })), 16000);
    // A limit above what is free changes nothing; no limit ("max") neither.
    assert.equal(freeMemory(fakeMachine({ free: 3500, limits: { "/": 8192 } })), 3500);
    assert.equal(freeMemory(fakeMachine({ free: 3500, group: "/a/b" })), 3500);
});

test("the limit of version 1 of the groups is read too", () => {
    assert.equal(freeMemory(fakeMachine({ free: 16000, version: 1, group: "/build", limits: { "/build": 4096 } })), 4096);
    assert.equal(freeMemory(fakeMachine({ free: 16000, version: 1, group: "/build" })), 16000);
    // A container of version 1 names its group by the path on the host, which is not there: its limit is at the root.
    assert.equal(freeMemory(fakeMachine({ free: 16000, version: 1, group: "/docker/0123", limits: { "/": 2048 } })), 2048);
});

test("the same command on a small machine and on a large one, limited or not", () => {
    const cost: Cost = { cpu: 1, memory: 500 };
    const table: [cpus: number, files: ReturnType<typeof fakeMachine>, workers: number][] = [
        [4, fakeMachine({ free: 3500 }), 4],
        [2, fakeMachine({ free: 7000 }), 2],
        [4, fakeMachine({ free: 16000 }), 4],
        [16, fakeMachine({ free: 16000 }), 16],
        // 16 CPUs and 16 GB with a limit of 4 GiB: 3174 MiB for work.
        [16, fakeMachine({ free: 16000, limits: { "/": 4096 } }), 6],
        // The quota of CPUs of a group is in the count that Node gives: 16 CPUs with a quota of 2.
        [2, fakeMachine({ free: 16000, limits: { "/": 4096 } }), 2],
    ];
    for (const [count, files, expected] of table) assert.equal(workers(read(files, count), cost, "a test"), expected);
    assert.throws(() => workers(read(fakeMachine({ free: 16000, limits: { "/": 1024 } }), 16), cost, "a test"), /has 409 MiB for work \(1024 MiB free/);
});

test("a machine that does not say its memory is not read as an empty one, or as one without limits", () => {
    const files = fakeMachine({ free: 3500, limits: { "/": 2048 } });
    assert.throws(() => freeMemory({ ...files, meminfo: "/nowhere/meminfo" }), /^Error: \/nowhere\/meminfo is not there, so the free memory of this machine is not known: say the machine yourself, as in MACHINE=4x3500/);
    writeFileSync(files.meminfo, "MemTotal:        8000000 kB\nMemFree:         100000 kB\n");
    assert.throws(() => freeMemory(files), /has no line MemAvailable/);
    const limited = fakeMachine({ free: 3500, limits: { "/": 2048 } });
    writeFileSync(`${limited.cgroups}/memory.max`, "a lot\n");
    assert.throws(() => freeMemory(limited), /memory\.max holds "a lot", which is no limit of memory/);
    // A machine with no groups at all has no limit.
    assert.equal(freeMemory({ ...fakeMachine({ free: 3500 }), cgroup: "/nowhere/cgroup" }), 3500);
});

test("this machine can be read", () => {
    const here = machine({});
    assert.ok(Number.isInteger(here.cpus) && here.cpus >= 1, String(here.cpus));
    assert.ok(Number.isInteger(here.memory) && here.memory >= 1, String(here.memory));
});
