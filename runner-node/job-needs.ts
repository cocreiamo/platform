// What a job VM of the node must give to the checks that every project inherits. Two parts of this repository must
// agree here, and nothing made them: the node says how large a job VM is (roles/runner_node/defaults/main.yml), and
// an inherited check says what one worker of it costs (inherited/costs.ts) and refuses a machine with less
// (inherited/machine.ts). From v9.5.0 the default VM had 2816 MiB, and `measure-pages` was refused on it every time.
//
// The contract, which job-needs.test.ts holds the default to and the apply holds every node to:
//
//     forWork(vm memory − what a job VM has taken before a check starts) ≥ the memory of one worker of the hungriest check
//
// `forWork` is the formula of inherited/machine.ts itself, reserve and all: it is called here, not written again.
// The apply is Ansible and reads no TypeScript, so `text` below writes what it needs in job-needs.yml, a file that
// write-job-needs.ts writes and check:job-needs compares.
import { costs } from "../inherited/costs.ts";
import { type Cost, forWork } from "../inherited/machine.ts";

/**
 * What a job VM has taken before a check starts, in MiB: the declared size of the VM less the memory that the check
 * finds free. It is the kernel of the VM, its system, Docker, the runner agent, the container of the job, and what
 * the earlier steps of the job left.
 *
 * Measured once, on a real node, in the job Verify of a site repository: a VM of 2816 MiB, and `measure-pages`
 * found 1717 MiB free, so 1099 were taken; rounded up to the hundred.
 *
 * To measure it again: `measure-pages` prints the free memory that it found before it starts Chrome, and the first
 * step of the job Verify (.github/workflows/verify.yml) prints MemTotal and MemAvailable of the VM at the start of
 * the job. Read them in a job that ran on the node, take the first from the `runner_node_vm_memory_mib` of that
 * node, and write the number and the day here. Then `mise run runner-node:write-job-needs`.
 */
export const takenBeforeACheck = { mib: 1100, measured: "2026-12-26", vmMemoryMib: 2816, freeAtTheCheckMib: 1717 } as const;

/** The inherited check whose one worker takes the most memory, with that memory in MiB. */
export function hungriest(table: Record<string, Cost> = costs): { check: string; memoryMib: number } {
    const [first, ...rest] = Object.entries(table).map(([check, cost]) => ({ check, memoryMib: cost.memory }));
    if (first === undefined) throw new Error("no inherited check declares a cost");
    return rest.reduce((most, each) => (each.memoryMib > most.memoryMib ? each : most), first);
}

/** The memory that the workers of a check share in a job VM of this size, in MiB, as the check itself will count it. */
export function roomInAJobVm(vmMemoryMib: number, takenMib: number = takenBeforeACheck.mib): number {
    return forWork({ cpus: 1, memory: vmMemoryMib - takenMib });
}

/** The smallest job VM, in whole MiB, where one worker that needs `memoryMib` has room. */
export function leastVmMemoryMib(memoryMib: number, takenMib: number = takenBeforeACheck.mib): number {
    let size = takenMib + memoryMib;
    while (roomInAJobVm(size, takenMib) < memoryMib) size += 1;
    return size;
}

/** The text of job-needs.yml: what the apply needs of all this, as flat YAML with the names of the role. */
export function text(table: Record<string, Cost> = costs, takenMib: number = takenBeforeACheck.mib): string {
    const { check, memoryMib } = hungriest(table);
    return [
        "# What a job VM must give to the checks that every project inherits. Written by",
        "# `mise run runner-node:write-job-needs` from inherited/costs.ts and runner-node/job-needs.ts, which say what each",
        "# number is: change them there, never here. check:job-needs fails when this file is not what the command writes.",
        "# The apply refuses a job VM under the last number (tasks/preflight.yml).",
        `runner_node_hungriest_check: ${check}`,
        `runner_node_hungriest_check_memory_mib: ${memoryMib}`,
        `runner_node_vm_taken_before_a_check_mib: ${takenMib}`,
        `runner_node_vm_memory_least_mib: ${leastVmMemoryMib(memoryMib, takenMib)}`,
        "",
    ].join("\n");
}
