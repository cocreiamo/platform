// Looks whether what is online is what resources.yaml says: a plan is made now, read, and kept nowhere.
//
// The answer is read from the plan itself, as `tofu show -json` writes it, never from how the plan ended. OpenTofu
// ends `plan -detailed-exitcode` with 2 when something would change. Atmos, with `ci.enabled` as atmos.yaml has it,
// ends with 0 all the same: its `components.terraform.ci.exit_codes` reads 2 as a success unless told otherwise.
// Learnt on 2026-12-24: the nightly look waited for that 2, could never get it, and so could never report a change.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run, type RunOptions } from "../lib/run.ts";
import { Failure } from "../lib/task.ts";

interface Change { actions?: unknown; importing?: unknown }
interface Shown {
    format_version?: unknown;
    planned_values?: unknown;
    errored?: unknown;
    resource_changes?: { address?: unknown; previous_address?: unknown; change?: Change }[];
    output_changes?: Record<string, Change>;
}

const UNKNOWN = "what would change is not known";

/** One thing that a plan would touch: a resource by its address, or an output, and what would be done to it. */
export interface Planned {
    what: string;
    /** As OpenTofu names them: create, update, delete, and import and move for what is taken over as it is. */
    done: string[];
    /** A resource, which exists online; not an output, which is a value in the state. */
    resource: boolean;
}

/** One line for each thing that a plan would touch, with what would be done to it. */
export const lines = (planned: readonly Planned[]): string[] => planned.map(({ what, done }) => `${what}: ${done.join(", ")}`);

/** As `plannedIn`, one line each. */
export const changesIn = (shown: string): string[] => lines(plannedIn(shown));

/**
 * What a plan would change, from what `atmos terraform show -json <plan>` writes for it: each resource or output,
 * with what would be done to it, sorted. Empty when the plan changes nothing. An answer that is not a whole plan
 * throws, and is never read as "nothing would change".
 */
export function plannedIn(shown: string): Planned[] {
    let answer: Shown;
    try {
        // In a job of GitHub, Atmos puts `::group::` and `::endgroup::` around what tofu writes: those lines are for GitHub.
        answer = JSON.parse(shown.split("\n").filter((line) => !line.startsWith("::")).join("\n")) as Shown;
    } catch {
        throw new Failure(`\`tofu show -json\` did not answer with JSON: ${UNKNOWN}`);
    }
    // 1.x: OpenTofu promises that a newer 1.x only adds to what is read here.
    if (answer === null || typeof answer.format_version !== "string" || !answer.format_version.startsWith("1.")) throw new Failure(`\`tofu show -json\` did not answer as its format 1 says: ${UNKNOWN}`);
    // The same command shows the state when it is given no plan, and a state has no `planned_values`.
    if (typeof answer.planned_values !== "object" || answer.planned_values === null) throw new Failure(`\`tofu show -json\` did not answer with a plan: ${UNKNOWN}`);
    if (answer.errored !== false) throw new Failure(`The plan did not end well: ${UNKNOWN}`);
    const changes: Planned[] = [];
    const add = (what: string, resource: boolean, change: Change | undefined, moved = false): void => {
        const actions = change?.actions;
        if (!Array.isArray(actions) || actions.length === 0 || !actions.every((each) => typeof each === "string")) throw new Failure(`The plan does not say what it would do to ${what}: ${UNKNOWN}`);
        // What OpenTofu itself counts as a change: anything but "no-op", and a record taken over or moved as it is.
        const done = [...actions.filter((each) => each !== "no-op"), ...(change?.importing ? ["import"] : []), ...(moved ? ["move"] : [])];
        if (done.length > 0) changes.push({ what, done, resource });
    };
    // A plan with no resource at all has no `resource_changes`.
    for (const each of answer.resource_changes ?? []) add(typeof each.address === "string" ? each.address : "a resource without an address", true, each.change, each.previous_address !== undefined);
    for (const [name, change] of Object.entries(answer.output_changes ?? {})) add(`output ${name}`, false, change);
    return changes.sort((a, b) => (lines([a])[0]! < lines([b])[0]! ? -1 : 1));
}

/**
 * Plans one component now and gives what the plan would change, as `plannedIn` reads it. The plan is written outside
 * the component, where Atmos does not look for a reviewed plan, and deleted before this returns: a plan that nobody
 * reviews must not be kept, or the next change on main could take it for a reviewed one. A plan that cannot be made
 * throws.
 */
export function look(component: string, where: Pick<RunOptions, "cwd" | "env">): Planned[] {
    const folder = mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), "look-"));
    try {
        const plan = join(folder, "plan");
        const atmos = (verb: string, options: string[], more: RunOptions = {}) => run("atmos", ["terraform", verb, component, "--stack", "production", ...options], { ...where, ...more });
        atmos("plan", ["--skip-planfile", "--", `-out=${plan}`]);
        return plannedIn(atmos("show", ["--", "-json", plan], { capture: true }).output);
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}
