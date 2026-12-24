import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { Failure } from "../lib/task.ts";
import { runStages, stagesOf, startWithMise, type Running, type Start, type Step, type Task } from "./ci.ts";

const INHERITED = "/platform/inherited/tasks";
const inherited = (name: string): Task => ({ name, source: `${INHERITED}/${name.replace(":", "/")}.ts` });
const ofTheProject = (name: string): Task => ({ name, source: "/project/mise.toml" });
const names = (stages: Step[][]) => stages.map((stage) => stage.map((step) => step.tasks.join(" + ")));

test("the inherited checks start beside update; the checks of the project, build and test follow; the pages are measured last", () => {
    const tasks = [inherited("ci"), inherited("check"), inherited("update"), inherited("check:secrets"), inherited("check:licences"), ofTheProject("check:types"), ofTheProject("check:links"), ofTheProject("build"), ofTheProject("test"), inherited("measure-pages")];
    assert.deepEqual(names(stagesOf(tasks, INHERITED, true)), [["check:licences + check:secrets", "update"], ["check:links + check:types"], ["build"], ["test"], ["measure-pages"]]);
});

test("a repository runs only the steps that it has", () => {
    const tasks = [inherited("check"), inherited("check:secrets"), inherited("update"), inherited("measure-pages")];
    assert.deepEqual(names(stagesOf(tasks, INHERITED, false)), [["check:secrets", "update"]]);
    assert.deepEqual(names(stagesOf([ofTheProject("test")], INHERITED, false)), [["test"]]);
});

test("on main after the merge queue, `ci build` installs the packages and builds, and checks and tests nothing", () => {
    const tasks = [inherited("check"), inherited("update"), inherited("check:secrets"), ofTheProject("check:types"), ofTheProject("build"), ofTheProject("test"), inherited("measure-pages")];
    assert.deepEqual(names(stagesOf(tasks, INHERITED, true, "build")), [["update"], ["build"]]);
    assert.deepEqual(names(stagesOf([ofTheProject("build")], INHERITED, false, "build")), [["build"]]);
});

test("ci takes one word, build, and refuses any other", () => {
    const ci = (...args: string[]) => spawnSync("node", [join(import.meta.dirname, "tasks/ci.ts"), ...args], { encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "" } });
    for (const args of [["test"], ["build", "test"], ["--build"]]) {
        const refused = ci(...args);
        assert.equal(refused.status, 1, args.join(" "));
        assert.match(refused.stderr, /mise run ci build runs update and build alone/);
        assert.doesNotMatch(refused.stdout, /──/, "nothing started");
    }
});

// What decides "inherited" is where the command is defined, never its name: a project may name a check as it likes.
test("a check that the project defines waits for update, whatever its name and wherever the folder of the platform is", () => {
    const stages = stagesOf([inherited("check:secrets"), inherited("update"), { name: "check:licences-of-fonts", source: "/project/mise-tasks/check/licences-of-fonts.ts" }, { name: "check:near", source: `${INHERITED}-of-the-project/check/near.ts` }], INHERITED, false);
    assert.deepEqual(names(stages), [["check:secrets", "update"], ["check:licences-of-fonts + check:near"]]);
});

test("in this repository, ci runs every check that `mise run check` runs, and no check twice", () => {
    const mise = (...args: string[]) => spawnSync("mise", args, { encoding: "utf8", cwd: join(import.meta.dirname, "..") }).stdout;
    const tasks = JSON.parse(mise("tasks", "ls", "--json", "--hidden")) as Task[];
    // Without colours: a job of GitHub asks every program for them, and the names are matched as text.
    const dry = spawnSync("mise", ["run", "--dry-run", "check:*"], { encoding: "utf8", cwd: join(import.meta.dirname, ".."), env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0", CLICOLOR_FORCE: "0", MISE_COLOR: "0" } });
    // `mise run check` starts `check:*` (tasks/check.ts): a dry run of that pattern names what mise would start.
    const ofCheck = [...new Set([...(dry.stdout + dry.stderr).matchAll(/^\[(check:[^\]]+)\]/gm)].map((found) => found[1]!))].sort();
    assert.ok(ofCheck.length > 0, "mise names no check");
    const stages = stagesOf(tasks, join(import.meta.dirname, "tasks"), false);
    assert.deepEqual(stages.flat().flatMap((step) => step.tasks.filter((name) => name.startsWith("check:"))).sort(), ofCheck);
    assert.deepEqual(names(stages)[1], ["check:types"], "the one check that this repository adds needs its packages");
});

/** Steps that end when the test says so, and what was shown, block after block. */
function played() {
    const shown: string[] = [];
    const steps = new Map<string, { end(status: number): void; stopped: boolean; kept: boolean }>();
    const start: Start = (step, kept): Running => {
        let end!: (status: number) => void;
        const ended = new Promise<number>((resolve) => (end = resolve));
        const state = { end, stopped: false, kept };
        steps.set(step.name, state);
        return { ended, written: () => (kept ? `lines of ${step.name}\n` : ""), stop: () => {
            state.stopped = true;
            end(143);
        } };
    };
    return { start, steps, shown, show: (text: string) => void shown.push(text) };
}
const step = (name: string): Step => ({ name, tasks: [name] });
const settled = () => wait(0);

test("steps of one stage start together and are kept; a step alone writes as it goes; the next stage waits", async () => {
    const { start, steps, shown, show } = played();
    const done = runStages([[step("check"), step("update")], [step("build")]], start, show, false);
    await settled();
    assert.deepEqual([...steps.keys()], ["check", "update"], "build waits for both");
    assert.deepEqual([steps.get("check")!.kept, steps.get("update")!.kept], [true, true]);
    steps.get("update")!.end(0);
    await settled();
    assert.deepEqual(shown, ["\n── update ──\nlines of update\n"], "a step is shown whole as soon as it ends");
    steps.get("check")!.end(0);
    await settled();
    assert.equal(steps.get("build")!.kept, false, "a step alone is not kept: its lines come as it writes them");
    steps.get("build")!.end(0);
    await done;
    assert.deepEqual(shown, ["\n── update ──\nlines of update\n", "\n── check ──\nlines of check\n", "\n── build ──\n"]);
});

test("when a step fails, the others are stopped at once, nothing more starts, and its block is the last one", async () => {
    const { start, steps, shown, show } = played();
    const done = runStages([[step("check"), step("update")], [step("build")]], start, show, false);
    await settled();
    steps.get("check")!.end(1);
    await assert.rejects(done, (error) => error instanceof Failure && error.message === "check failed");
    assert.equal(steps.get("update")!.stopped, true);
    assert.equal(steps.has("build"), false);
    assert.deepEqual(shown, ['\n── update: stopped, because "check" failed ──\nlines of update\n', "\n── check: failed ──\nlines of check\n"]);
});

test("a step that had ended well is shown before the one that fails", async () => {
    const { start, steps, shown, show } = played();
    const done = runStages([[step("check"), step("update")]], start, show, false);
    await settled();
    steps.get("check")!.end(0);
    await settled();
    steps.get("update")!.end(1);
    await assert.rejects(done, /update failed/);
    assert.deepEqual(shown.map((text) => text.split("\n")[1]), ["── check ──", "── update: failed ──"]);
});

test("a step alone that fails stops everything: its lines are already the last ones", async () => {
    const { start, steps, shown, show } = played();
    const done = runStages([[step("build")], [step("test")]], start, show, false);
    await settled();
    steps.get("build")!.end(2);
    await assert.rejects(done, /build failed/);
    assert.equal(steps.has("test"), false);
    assert.deepEqual(shown, ["\n── build ──\n"]);
});

test("in a job of GitHub a step that passed is folded, and the one that failed is open", async () => {
    const { start, steps, shown, show } = played();
    const done = runStages([[step("check"), step("update")]], start, show, true);
    await settled();
    steps.get("update")!.end(0);
    await settled();
    steps.get("check")!.end(1);
    await assert.rejects(done, /check failed/);
    assert.deepEqual(shown, ["::group::update\nlines of update\n::endgroup::\n", "\n── check: failed ──\nlines of check\n"]);
});

// The real thing, with a program in place of mise: what a step writes is kept in the order it wrote it, errors among
// the rest, and stopping a step stops what it started too.
test("a kept step gives its lines in order, and a stopped one takes with it what it started", async () => {
    const { start } = startWithMise("node", ["-e", "console.log('one'); console.error('two'); console.log(process.argv.slice(1).join(' '))"]);
    const said = start({ name: "said", tasks: ["check:a", "check:b"] }, true);
    assert.equal(await said.ended, 0);
    assert.equal(said.written(), "one\ntwo\ncheck:a ::: check:b\n", "several commands go to one `mise run`, which decides how many run at once");

    const mark = join(mkdtempSync(join(tmpdir(), "ci-test-")), "the child went on");
    // It starts a child of its own that would write the file after a while, as `mise run update` starts npm.
    const parent = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(`setTimeout(() => require("node:fs").writeFileSync(${JSON.stringify(mark)}, ""), 1500)`)}], { stdio: "inherit" }); console.log("started"); setTimeout(() => {}, 60000)`;
    const slow = startWithMise("node", ["-e", parent]).start({ name: "slow", tasks: [] }, true);
    await wait(500);
    slow.stop();
    assert.notEqual(await slow.ended, 0);
    assert.equal(slow.written(), "started\n");
    await wait(1500);
    assert.equal(existsSync(mark), false, "what the step started went on after the step was stopped");
});

test("a program that does not start is a step that failed, and says why", async () => {
    const missing = startWithMise("a-program-that-is-not-there").start({ name: "x", tasks: ["x"] }, true);
    assert.equal(await missing.ended, 1);
    assert.match(missing.written(), /a-program-that-is-not-there did not start/);
});
