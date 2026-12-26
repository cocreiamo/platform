// Where the output of a run of the tests is kept, and that the tests of this repository keep theirs there. On
// 2026-12-25 a test failed once and passed when it was run again, and its name was lost with the first output:
// `mise run test` wrote to the terminal alone.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { alone, installed, node, platformCopy } from "../lib/fake-platform.ts";
import { runInTest } from "../lib/run-in-test.ts";
import { KEPT_DAYS, newFile } from "./test-output.ts";

const NOW = new Date("2026-12-26T10:20:30.456Z");
const DAY = 86_400_000;

test("each run gets a file of its own, in a folder of the machine that is named after the repository", () => {
    const machine = mkdtempSync(join(tmpdir(), "machine-"));
    const first = newFile(machine, "/home/somebody/a-site", NOW, 41);
    assert.equal(first, join(machine, "test-output", "a-site", "2026-12-26T10-20-30.456Z-41.txt"));
    // The folder is there for the reporter of Node, which makes none; the file is its to write.
    assert.deepEqual(readdirSync(join(machine, "test-output", "a-site")), []);
    // Two runs that start in the same instant, as two agents start them, are two processes.
    assert.notEqual(newFile(machine, "/home/somebody/a-site", NOW, 42), first);
    assert.notEqual(newFile(machine, "/home/somebody/a-site", new Date(NOW.getTime() + 1), 41), first);
});

test("the files of the last two weeks stay, whatever the run that wrote them found, and older ones go when a new run starts", () => {
    const machine = mkdtempSync(join(tmpdir(), "machine-"));
    const folder = join(machine, "test-output", "a-site");
    mkdirSync(folder, { recursive: true });
    for (const [name, days] of [["old.txt", KEPT_DAYS + 1], ["recent.txt", KEPT_DAYS - 1], ["of-today.txt", 0]] as const) {
        writeFileSync(join(folder, name), name);
        utimesSync(join(folder, name), new Date(NOW.getTime() - days * DAY), new Date(NOW.getTime() - days * DAY));
    }
    newFile(machine, "/home/somebody/a-site", NOW, 41);
    assert.deepEqual(readdirSync(folder).sort(), ["of-today.txt", "recent.txt"]);
});

test("the tests of this repository keep what they wrote: a test that fails is named in the file of its run, and the next run writes another file", () => {
    // The line of mise.toml as it is, in a repository with one test that fails, run by the real mise.
    const line = /^\[tasks\.test\]\n(?:.*\n)*?run = "(.*)"$/m.exec(readFileSync(join(import.meta.dirname, "../mise.toml"), "utf8"))?.[1] ?? "";
    assert.notEqual(line, "", "mise.toml has no [tasks.test] with a run");
    const data = installed({});
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "repository-")));
    const machine = realpathSync(mkdtempSync(join(tmpdir(), "machine-")));
    writeFileSync(join(folder, "mise.toml"), `[settings]\nexperimental = true\nlockfile = true\n\n[task_config]\nincludes = ["${platformCopy()}/inherited/tasks"]\n\n[tools]\n${node.asked}\n\n[tasks.test]\nrun = "${line}"\n`);
    writeFileSync(join(folder, "mise.lock"), `lockfile_version = 5\n\n${node.lines}`);
    mkdirSync(join(folder, "shop"));
    writeFileSync(join(folder, "shop/cart.test.ts"), `import { test } from "node:test";\ntest("a cart that is empty costs nothing", () => { throw new Error("it cost 3"); });\ntest("a cart is a cart", () => {});\n`);
    // NODE_TEST_CONTEXT: the Node that runs this file says through it that a run of tests is going on, and one started inside it would run no file.
    const run = () => runInTest("mise", ["run", "test"], { cwd: folder, env: { ...alone(data, folder), MACHINE: "4x3500", TMPDIR: machine, NODE_TEST_CONTEXT: undefined } });
    const kept = () => readdirSync(join(machine, "test-output", basename(folder))).sort();

    const first = run();
    assert.equal(first.status, 1, first.output);
    // What the reader of the terminal saw, as before.
    assert.match(first.stdout, /✖ a cart that is empty costs nothing/);
    const [file = "", ...more] = kept();
    assert.deepEqual(more, []);
    const written = readFileSync(join(machine, "test-output", basename(folder), file), "utf8");
    assert.match(written, /✖ a cart that is empty costs nothing/);
    assert.match(written, /it cost 3/);
    assert.match(written, /✔ a cart is a cart/);
    // Where it is, is told beside the output, not in it.
    assert.ok(first.stderr.includes(join(machine, "test-output", basename(folder), file)), first.stderr);

    // The run that is started again, and may pass, leaves the first file as it is.
    run();
    assert.equal(kept().length, 2);
    assert.equal(readFileSync(join(machine, "test-output", basename(folder), file), "utf8"), written);
});
