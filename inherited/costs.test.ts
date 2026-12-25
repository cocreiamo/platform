import assert from "node:assert/strict";
import { test } from "node:test";
import { costs, isKind, leftToTheTool, type Kind } from "./costs.ts";
import { pretended, workers } from "./machine.ts";

/** The workers of every kind on a machine, in the order of the table. */
const on = (machine: string) => Object.fromEntries(Object.entries(costs).map(([kind, cost]) => [kind, workers(pretended(machine), cost, kind)]));

test("what each kind gets on the machines that we run on: the same command, another number", () => {
    const table: Record<string, Record<Kind, number>> = {
        // Our own machine for a job: 4 CPUs and 3.5 GB. The memory decides for OpenTofu.
        "4x3500": { check: 4, "node-test": 4, "php-test": 4, tofu: 3, "measure-pages": 1 },
        // A machine of GitHub for a private repository: 2 CPUs and 8 GB.
        "2x7000": { check: 2, "node-test": 2, "php-test": 2, tofu: 2, "measure-pages": 1 },
        "4x7000": { check: 4, "node-test": 4, "php-test": 4, tofu: 4, "measure-pages": 1 },
        // A machine of GitHub for a public repository: 4 CPUs and 16 GB.
        "4x16000": { check: 4, "node-test": 4, "php-test": 4, tofu: 4, "measure-pages": 1 },
        "16x16000": { check: 16, "node-test": 16, "php-test": 16, tofu: 16, "measure-pages": 1 },
        // Many CPUs and little memory, as a computer with much open: the memory decides for all.
        "16x3500": { check: 6, "node-test": 5, "php-test": 10, tofu: 3, "measure-pages": 1 },
        "16x7000": { check: 14, "node-test": 11, "php-test": 16, tofu: 8, "measure-pages": 1 },
    };
    for (const [machine, expected] of Object.entries(table)) assert.deepEqual(on(machine), expected, machine);
});

test("a machine too small for one worker of a kind is refused for that kind only", () => {
    // 1500 MiB free leave 838 MiB for work: a check fits, a Chrome does not.
    assert.equal(workers(pretended("2x1500"), costs.check, "check"), 2);
    assert.throws(() => workers(pretended("2x1500"), costs["measure-pages"], "measure-pages"), /has 838 MiB for work .* one worker of measure-pages needs 1200 MiB/);
});

test("every cost has its reason, and whole numbers of MiB", () => {
    for (const [kind, cost] of Object.entries(costs)) {
        assert.ok(cost.why.length > 20, kind);
        assert.ok(Number.isInteger(cost.memory) && cost.memory > 0 && cost.cpu > 0, kind);
    }
});

test("a tool that is left to itself has no cost here, and says why", () => {
    for (const [name, why] of Object.entries(leftToTheTool)) {
        assert.equal(isKind(name), false, name);
        assert.ok(why.length > 20, name);
    }
    assert.equal(isKind("node-test"), true);
    assert.equal(isKind("toString"), false);
});
