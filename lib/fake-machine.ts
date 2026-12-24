// For the tests of what reads a machine (machine.ts): a folder with the files where Linux says the free memory and
// the limits of the group of a process, written as the kernel writes them. No test reads the real machine.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MachineFiles } from "./machine.ts";

const MiB = 1024 * 1024;

export interface FakeMachine {
    /** MemAvailable of /proc/meminfo, in MiB. */
    free: number;
    /** The group that the process is in. A container sees its own group as `/`. */
    group?: string;
    /** Version 2 of the groups has one tree, version 1 has one for the memory. */
    version?: 1 | 2;
    /** The limit of memory of a group, in MiB, by the path of the group: `{ "/build": 4096 }`. No entry is no limit. */
    limits?: Record<string, number>;
}

/** Writes the machine in a new folder and says where its files are. */
export function fakeMachine({ free, group = "/", version = 2, limits = {} }: FakeMachine): MachineFiles {
    const folder = mkdtempSync(join(tmpdir(), "machine-"));
    const files = { meminfo: join(folder, "meminfo"), cgroup: join(folder, "cgroup"), cgroups: join(folder, "sys") };
    writeFileSync(files.meminfo, `MemTotal:       ${String(free * 2 * 1024).padStart(8)} kB\nMemFree:        ${String(free * 512).padStart(8)} kB\nMemAvailable:   ${String(free * 1024).padStart(8)} kB\nBuffers:           10000 kB\n`);
    writeFileSync(files.cgroup, version === 2 ? `0::${group}\n` : `12:cpu,cpuacct:${group}\n5:memory:${group}\n1:name=systemd:${group}\n`);
    const root = version === 2 ? files.cgroups : join(files.cgroups, "memory");
    const name = version === 2 ? "memory.max" : "memory.limit_in_bytes";
    // Every group on the way has the file; the root of version 2 has none, as on a real machine.
    const groups = group.split("/").filter(Boolean).map((_, index, parts) => `/${parts.slice(0, index + 1).join("/")}`);
    for (const each of [...(version === 1 ? ["/"] : []), ...groups, ...Object.keys(limits)]) {
        mkdirSync(join(root, each), { recursive: true });
        // Version 1 says "no limit" with the largest number of pages that it can count.
        const none = version === 2 ? "max" : "9223372036854771712";
        writeFileSync(join(root, each, name), `${limits[each] === undefined ? none : limits[each] * MiB}\n`);
    }
    return files;
}
