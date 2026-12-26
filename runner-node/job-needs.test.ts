import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { costs } from "../inherited/costs.ts";
import { pretended, workers } from "../inherited/machine.ts";
import { declared } from "./acceptance/declared.ts";
import { hungriest, leastVmMemoryMib, roomInAJobVm, takenBeforeACheck, text } from "./job-needs.ts";

const here = import.meta.dirname;

test("the hungriest inherited check is the one whose worker takes the most memory", () => {
    assert.deepEqual(hungriest(), { check: "measure-pages", memoryMib: 1200 });
    assert.deepEqual(hungriest({ small: { cpu: 1, memory: 10 }, large: { cpu: 1, memory: 30 }, middle: { cpu: 4, memory: 20 } }), { check: "large", memoryMib: 30 });
    assert.throws(() => hungriest({}), /no inherited check declares a cost/);
});

test("what a job VM has taken before a check starts is the measure of a real job, rounded up", () => {
    const { mib, measured, vmMemoryMib, freeAtTheCheckMib } = takenBeforeACheck;
    assert.match(measured, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(mib >= vmMemoryMib - freeAtTheCheckMib && mib - (vmMemoryMib - freeAtTheCheckMib) < 100, "the measure, rounded up to the hundred");
});

test("the job VM of v9.5.0, 2816 MiB, is refused by the contract as the node refused it", () => {
    // What the job said: "This machine has 1033 MiB for work (1717 MiB free, less the reserve of 512 MiB and a tenth),
    // and one worker of measure-pages needs 1200 MiB".
    assert.throws(() => workers(pretended("4x1717"), costs["measure-pages"], "measure-pages"), /has 1033 MiB for work \(1717 MiB free.* one worker of measure-pages needs 1200 MiB/);
    assert.equal(roomInAJobVm(2816), 1032);
    assert.ok(roomInAJobVm(2816) < hungriest().memoryMib);
});

test("the default job VM of the node gives one worker of every inherited check room to run", () => {
    const size = declared("/nowhere").vm_memory_mib as number;
    const { check, memoryMib } = hungriest();
    const room = roomInAJobVm(size);
    assert.ok(room >= memoryMib, `a job VM of ${size} MiB has taken ${takenBeforeACheck.mib} before a check starts and leaves ${room} MiB for work: one worker of ${check} needs ${memoryMib}`);
    // And the checks say the same of the machine that such a VM is when they start: none is refused.
    for (const [kind, cost] of Object.entries(costs)) assert.ok(workers(pretended(`4x${size - takenBeforeACheck.mib}`), cost, kind) >= 1, kind);
});

test("the smallest job VM is the first size where the hungriest check has room", () => {
    assert.equal(leastVmMemoryMib(1200, 1100), 3003);
    assert.ok(roomInAJobVm(3003, 1100) >= 1200 && roomInAJobVm(3002, 1100) < 1200);
    assert.equal(leastVmMemoryMib(400, 1100), 2114);
});

test("job-needs.yml is what the command writes from the costs", () => {
    assert.equal(readFileSync(join(here, "job-needs.yml"), "utf8"), text(), "run `mise run runner-node:write-job-needs`");
    assert.match(text({ one: { cpu: 1, memory: 400 } }, 1000), /\nrunner_node_hungriest_check: one\nrunner_node_hungriest_check_memory_mib: 400\nrunner_node_vm_taken_before_a_check_mib: 1000\nrunner_node_vm_memory_least_mib: 2014\n$/);
});
