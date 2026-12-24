#!/usr/bin/env node
//MISE description="Print how many workers of a kind of work fit this machine: mise run workers <kind>, or mise run workers --cpu <n> --memory <MiB> [--max <n>]"
//MISE quiet=true
// For a command of a project that starts several of something: it asks here for the number, and writes none. The
// formula and the reading of the machine are in lib/machine.ts, the kinds in lib/costs.ts. Only the number is
// written to the output, so a shell takes it as it is: `node --test --test-concurrency=$(mise run workers node-test)`.
import { parseArgs } from "node:util";
import { costs, isKind, leftToTheTool } from "../../lib/costs.ts";
import { machine, workers, workersUndeclared, type Cost } from "../../lib/machine.ts";
import { Failure, task } from "../../lib/task.ts";

const usage = "mise run workers <kind>, or mise run workers --cpu <n> --memory <MiB> [--max <n>]";
const kinds = Object.keys(costs).join(", ");

/** What the command was asked: a kind, a cost of the caller's own, or nothing. */
function asked(args: string[]): { kind: string; cost: Cost } | undefined {
    let parsed;
    try {
        parsed = parseArgs({ args, options: { cpu: { type: "string" }, memory: { type: "string" }, max: { type: "string" } }, allowPositionals: true });
    } catch (error) {
        throw new Failure(`${(error as Error).message.split(". ")[0]}: ${usage}`);
    }
    const { values, positionals } = parsed;
    const [kind, ...rest] = positionals;
    const own = Object.keys(values).length > 0;
    if (rest.length > 0 || (kind !== undefined && own)) throw new Failure(`Name one kind of work, or give the cost of one worker, not both: ${usage}`);
    if (kind !== undefined) {
        if (isKind(kind)) return { kind, cost: costs[kind] };
        if (Object.hasOwn(leftToTheTool, kind)) throw new Failure(`${kind} gets no number here: ${leftToTheTool[kind]}. Leave it as it is`);
        throw new Failure(`"${kind}" is no kind of work that the platform knows the cost of (${kinds}): name one of them, or give what one worker costs: mise run workers --cpu <n> --memory <MiB> [--max <n>]`);
    }
    if (!own) return undefined;
    if (values.cpu === undefined || values.memory === undefined) throw new Failure(`A cost is the CPUs and the MiB of memory of one worker, both: ${usage}`);
    const number = (name: string, text: string) => {
        if (!/^\d+(\.\d+)?$/.test(text) || Number(text) <= 0) throw new Failure(`--${name} is "${text}": write a number above 0`);
        return Number(text);
    };
    const cost: Cost = { cpu: number("cpu", values.cpu), memory: number("memory", values.memory) };
    if (values.max !== undefined) {
        if (!/^[1-9]\d*$/.test(values.max)) throw new Failure(`--max is "${values.max}": write a whole number, 1 or more`);
        cost.max = Number(values.max);
    }
    return { kind: `${cost.cpu} CPU and ${cost.memory} MiB`, cost };
}

await task(() => {
    const what = asked(process.argv.slice(2));
    const here = machine();
    if (what !== undefined) {
        console.log(workers(here, what.cost, what.kind));
        return;
    }
    // Nothing was declared: one worker, and a line for the reader when the machine is small. Never a failure.
    const { workers: one, warning } = workersUndeclared(here);
    if (warning !== undefined) console.error(process.env.GITHUB_ACTIONS ? `::warning::${warning}` : warning);
    console.log(one);
});
