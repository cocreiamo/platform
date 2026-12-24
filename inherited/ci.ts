// What `mise run ci` runs, and in which order: the cheapest answer first.
//
// The inherited checks read the files of the repository and its history, and no package that `update` installs. So
// they start at once, beside `update`: a file without a licence or a workflow that is wrong is known before the
// packages are there. What comes after needs the packages, and runs one step at a time: the checks of the project,
// `build`, `test`. The pages are measured last and alone, because a browser that shares the machine measures the
// other work, not the pages.
//
// What is shown is one block for each step. Steps that run side by side would mix their lines, so each is kept and
// shown whole when it ends. When a step fails, the others are stopped and its block is the last thing shown.
import { spawn } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { closed, machineAlone, NOT_FOUND_BY_A_SHELL } from "../lib/of-the-machine.ts";
import { Failure } from "../lib/task.ts";

/** A command as `mise tasks ls --json` lists it: its name, and the file that defines it. */
export interface Task { name: string; source: string }

/** One block of what `ci` shows: the commands that one `mise run` starts together. */
export interface Step { name: string; tasks: string[] }

/**
 * The steps of `ci`, those that the repository has. Each line is a stage: its steps start together, and the next
 * stage starts when all of them ended well. `inherited` is the folder of the commands that every repository
 * inherits: a `check:<name>` defined there is an inherited check, and any other is a check of the project. With
 * `only` build, nothing is checked or tested: `update` and `build` alone.
 */
export function stagesOf(tasks: Task[], inherited: string, measuresPages: boolean, only?: "build"): Step[][] {
    const has = (name: string) => tasks.some((each) => each.name === name);
    const one = (name: string): Step[] => (has(name) ? [{ name, tasks: [name] }] : []);
    // What main runs after the merge queue has verified the change: the packages, and what a later job publishes.
    if (only === "build") return [one("update"), one("build")].filter((stage) => stage.length > 0);
    const checks = tasks.filter(({ name }) => name.startsWith("check:"));
    const ofThePlatform = (each: Task) => each.source.startsWith(`${inherited}${sep}`);
    const named = (name: string, of: Task[]): Step[] => (of.length > 0 ? [{ name, tasks: of.map((each) => each.name).sort() }] : []);
    return [
        [...named("check, what every repository inherits", checks.filter(ofThePlatform)), ...one("update")],
        named("check, what this repository adds", checks.filter((each) => !ofThePlatform(each))),
        one("build"),
        one("test"),
        // A project that says how good its pages must be has them measured, at the root or in its folder.
        measuresPages ? [{ name: "measure-pages", tasks: ["measure-pages"] }] : [],
    ].filter((stage) => stage.length > 0);
}

/** A step that has started. */
export interface Running {
    /** How it ended: 0 when well. */
    ended: Promise<number>;
    /** Ends it now, with everything it started. */
    stop(): void;
    /** What it wrote, when it was started `kept`; empty when it wrote for the reader as it went. */
    written(): string;
}

/** Starts a step. `kept`: what it writes is kept for later, and not shown as it comes. */
export type Start = (step: Step, kept: boolean) => Running;

/** Runs the stages, shows one block for each step, and throws for the first step that fails. */
export async function runStages(stages: Step[][], start: Start, show: (text: string) => void = (text) => void process.stdout.write(text), folds = process.env.GITHUB_ACTIONS === "true"): Promise<void> {
    const heading = (title: string) => show(`\n── ${title} ──\n`);
    const block = (title: string, text: string, fold: boolean) => {
        const lines = text === "" || text.endsWith("\n") ? text : `${text}\n`;
        // GitHub folds a group. A step that failed is never folded: its lines are what the reader came for.
        if (fold) show(`::group::${title}\n${lines}::endgroup::\n`);
        else show(`\n── ${title} ──\n${lines}`);
    };
    for (const stage of stages) {
        if (stage.length === 1) {
            const [step] = stage as [Step];
            heading(step.name);
            const status = await start(step, false).ended;
            if (status !== 0) throw new Failure(failedWith(step, status));
            continue;
        }
        const running = stage.map((step) => ({ step, ...start(step, true), status: undefined as number | undefined }));
        let failed: (typeof running)[number] | undefined;
        await Promise.all(running.map(async (each) => {
            each.status = await each.ended;
            if (failed !== undefined) return;
            if (each.status === 0) return block(each.step.name, each.written(), folds);
            failed = each;
            for (const other of running) if (other.status === undefined) other.stop();
        }));
        if (failed === undefined) continue;
        for (const each of running) if (each !== failed && each.status !== 0) block(`${each.step.name}: stopped, because "${failed.step.name}" failed`, each.written(), folds);
        block(`${failed.step.name}: failed`, failed.written(), false);
        throw new Failure(failedWith(failed.step, failed.status!));
    }
}

/** What to say of a step that failed. 127 is how a shell says that it did not find a program: then, what to write. */
const failedWith = (step: Step, status: number) => (status === 127 ? `${step.name} failed. ${NOT_FOUND_BY_A_SHELL}` : `${step.name} failed`);

/**
 * Starts the commands of a step with one `mise run`, which decides how many of them run at once. A step that is
 * `kept` writes to a file, its errors among its other lines as they came, and has a process group of its own, so
 * that stopping it stops what it started too.
 */
export function startWithMise(program = "mise", before: string[] = ["run"]): { start: Start; stopAll(): void } {
    const stops = new Set<() => void>();
    const start: Start = (step, kept) => {
        const folder = kept ? mkdtempSync(join(tmpdir(), "ci-")) : undefined;
        const file = folder === undefined ? undefined : join(folder, "written");
        const to = file === undefined ? ("inherit" as const) : openSync(file, "w");
        const child = spawn(program, [...before, ...step.tasks.flatMap((name, index) => (index === 0 ? [name] : [":::", name]))], { stdio: ["ignore", to, to], detached: kept, env: program === "mise" ? machineAlone() : closed() });
        if (typeof to === "number") closeSync(to);
        const stop = () => {
            try {
                if (kept) process.kill(-child.pid!, "SIGTERM");
                else child.kill("SIGTERM");
            } catch {
                // It ended by itself in the meantime.
            }
        };
        stops.add(stop);
        let text = "";
        const ended = new Promise<number>((resolve) => {
            // A program that does not start ends twice: once with the error, once as closed.
            let over = false;
            const end = (status: number, said = "") => {
                if (over) return;
                over = true;
                stops.delete(stop);
                if (file !== undefined) {
                    text = readFileSync(file, "utf8") + said;
                    rmSync(folder!, { recursive: true, force: true });
                }
                resolve(status);
            };
            child.on("error", (error) => end(1, `${program} did not start: ${error.message}\n`));
            child.on("close", (status) => end(status ?? 1));
        });
        return { ended, stop, written: () => text };
    };
    return { start, stopAll: () => stops.forEach((stop) => stop()) };
}
