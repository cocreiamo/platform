import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { Failure } from "../lib/task.ts";
import { runStages, stagesOf, startWithMise, type Running, type Start, type Step, type Task } from "./ci.ts";
import { runInTest } from "../lib/run-in-test.ts";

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
    const ci = (...args: string[]) => runInTest("node", [join(import.meta.dirname, "tasks/ci.ts"), ...args]);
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
    const mise = (...args: string[]) => runInTest("mise", args, { cwd: join(import.meta.dirname, "..") }).stdout;
    const tasks = JSON.parse(mise("tasks", "ls", "--json", "--hidden")) as Task[];
    const dry = runInTest("mise", ["run", "--dry-run", "check:*"], { cwd: join(import.meta.dirname, "..") });
    // `mise run check` starts `check:*` (tasks/check.ts): a dry run of that pattern names what mise would start.
    const ofCheck = [...new Set([...dry.output.matchAll(/^\[(check:[^\]]+)\]/gm)].map((found) => found[1]!))].sort();
    assert.ok(ofCheck.length > 0, "mise names no check");
    const stages = stagesOf(tasks, join(import.meta.dirname, "tasks"), false);
    assert.deepEqual(stages.flat().flatMap((step) => step.tasks.filter((name) => name.startsWith("check:"))).sort(), ofCheck);
    assert.deepEqual(names(stages)[1], ["check:boundaries + check:job-needs + check:lint + check:types"], "the checks that this repository adds wait for its packages");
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

// No wait below is for a time: each is for something that happens, and a time is only the most it may take. A machine
// under load is slow by seconds, so the child of the step is given longer than that before it goes on by itself.
const DEADLINE = 30_000;
const WENT_ON_AFTER = 10_000;

/** A connection to a program that listens at this path, as soon as it does. */
async function connected(path: string): Promise<Socket> {
    for (const end = Date.now() + DEADLINE; ; await wait(20)) {
        const socket = await new Promise<Socket | undefined>((resolve) => {
            const trying = connect(path);
            trying.once("connect", () => resolve(trying)).once("error", () => resolve(undefined));
        });
        if (socket !== undefined) return socket;
        assert.ok(Date.now() < end, `nothing listened at ${path}`);
    }
}

// The real thing, with a program in place of mise: what a step writes is kept in the order it wrote it, errors among
// the rest, and stopping a step stops what it started too.
test("a kept step gives its lines in order, and a stopped one takes with it what it started", async () => {
    const { start } = startWithMise("node", ["-e", "console.log('one'); console.error('two'); console.log(process.argv.slice(1).join(' '))"]);
    const said = start({ name: "said", tasks: ["check:a", "check:b"] }, true);
    assert.equal(await said.ended, 0);
    assert.equal(said.written(), "one\ntwo\ncheck:a ::: check:b\n", "several commands go to one `mise run`, which decides how many run at once");

    const folder = mkdtempSync(join(tmpdir(), "ci-test-"));
    const [mark, socket] = [join(folder, "the child went on"), join(folder, "socket")];
    // It starts a child of its own, as `mise run update` starts npm. That child listens, so that the test knows when it
    // runs and when it is gone: the system closes a connection when the program that held it ends. Left alone it would
    // write the file after a while, and end.
    const child = `require("node:net").createServer(() => {}).listen(${JSON.stringify(socket)}); setTimeout(() => { require("node:fs").writeFileSync(${JSON.stringify(mark)}, ""); process.exit(); }, ${WENT_ON_AFTER})`;
    const parent = `console.log("started"); require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(child)}], { stdio: "inherit" }); setTimeout(() => {}, 60000)`;
    const slow = startWithMise("node", ["-e", parent]).start({ name: "slow", tasks: [] }, true);
    const connection = await connected(socket);
    const closed = new Promise<void>((resolve) => connection.on("close", () => resolve()));
    slow.stop();
    assert.notEqual(await slow.ended, 0);
    assert.equal(slow.written(), "started\n");
    assert.equal(await Promise.race([closed.then(() => "gone"), wait(DEADLINE, "still there", { ref: false })]), "gone", "what the step started was still running long after the step was stopped");
    assert.equal(existsSync(mark), false, "what the step started went on after the step was stopped");
    rmSync(folder, { recursive: true, force: true });
});

test("a program that does not start is a step that failed, and says why", async () => {
    const missing = startWithMise("a-program-that-is-not-there").start({ name: "x", tasks: ["x"] }, true);
    assert.equal(await missing.ended, 1);
    assert.match(missing.written(), /a-program-that-is-not-there did not start/);
});
