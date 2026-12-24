// The command that gives a number of workers, and the inherited commands that ask for one. Each runs as a project
// runs it, on a machine that MACHINE pretends: 4 CPUs and 3500 MiB free is our own machine for a job.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { alone, installed, node, platformCopy } from "../lib/fake-platform.ts";

const tasks = join(import.meta.dirname, "tasks");

/** Runs an inherited command on a pretended machine, in a folder, and says how it ended. */
function command(name: string, machine: string, args: string[] = [], { cwd, env = {} }: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): { status: number; output: string; errors: string } {
    const result = spawnSync("node", [join(tasks, `${name}.ts`), ...args], { cwd, encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "", MACHINE: machine, ...env } });
    return { status: result.status ?? 1, output: result.stdout, errors: result.stderr };
}

const workers = (machine: string, ...args: string[]) => command("workers", machine, args);

/** A folder with a program `mise` that writes the words it was started with, to put in front of the real one. */
function miseThatSaysItsWords(): string {
    const folder = mkdtempSync(join(tmpdir(), "said-"));
    writeFileSync(join(folder, "mise"), `#!/bin/sh\necho "mise $*"\n`);
    chmodSync(join(folder, "mise"), 0o755);
    return folder;
}

test("a kind of work gets the number for the machine, and the output is that number alone", () => {
    assert.deepEqual(workers("4x3500", "node-test"), { status: 0, output: "4\n", errors: "" });
    assert.deepEqual(workers("4x3500", "tofu"), { status: 0, output: "3\n", errors: "" });
    assert.deepEqual(workers("16x16000", "node-test"), { status: 0, output: "16\n", errors: "" });
    assert.deepEqual(workers("16x16000", "measure-pages"), { status: 0, output: "1\n", errors: "" });
});

test("a kind of its own is given by what one worker costs", () => {
    assert.deepEqual(workers("16x3500", "--cpu", "1", "--memory", "800"), { status: 0, output: "3\n", errors: "" });
    assert.deepEqual(workers("16x16000", "--cpu", "1", "--memory", "800", "--max", "4"), { status: 0, output: "4\n", errors: "" });
    assert.deepEqual(workers("4x16000", "--cpu=0.5", "--memory=100"), { status: 0, output: "8\n", errors: "" });
});

test("a machine with no room for one worker ends the command with one line, and no number", () => {
    assert.deepEqual(workers("4x1000", "node-test"), { status: 1, output: "", errors: "This machine has 388 MiB for work (1000 MiB free, less the reserve of 512 MiB and a tenth), and one worker of node-test needs 500 MiB: free some memory, or run it on a larger machine\n" });
    assert.deepEqual(workers("4x1000", "--cpu", "1", "--memory", "800"), { status: 1, output: "", errors: "This machine has 388 MiB for work (1000 MiB free, less the reserve of 512 MiB and a tenth), and one worker of 1 CPU and 800 MiB needs 800 MiB: free some memory, or run it on a larger machine\n" });
});

test("with nothing declared the answer is 1 on every machine, with a warning on a small one and never a failure", () => {
    assert.deepEqual(workers("16x16000"), { status: 0, output: "1\n", errors: "" });
    const small = workers("4x3500");
    assert.deepEqual([small.status, small.output], [0, "1\n"]);
    assert.match(small.errors, /^Nothing says what one worker of this command costs, so it runs with one, which is taken to need 4096 MiB, and this machine has 2638 MiB for work: it may run out of memory\. Declare the cost: .*\n$/);
    const tiny = workers("1x100");
    assert.deepEqual([tiny.status, tiny.output], [0, "1\n"]);
    // GitHub shows it on the run.
    assert.match(command("workers", "4x3500", [], { env: { GITHUB_ACTIONS: "true" } }).errors, /^::warning::Nothing says/);
});

test("what is asked wrongly is refused with what to write", () => {
    const refused = (says: RegExp, ...args: string[]) => {
        const { status, output, errors } = workers("4x3500", ...args);
        assert.deepEqual([status, output], [1, ""], args.join(" "));
        assert.match(errors, says);
    };
    refused(/^"node-tests" is no kind of work that the platform knows the cost of \(check, node-test, php-test, tofu, measure-pages\): name one of them, or give what one worker costs: mise run workers --cpu <n> --memory <MiB> \[--max <n>\]\n$/, "node-tests");
    refused(/^A cost is the CPUs and the MiB of memory of one worker, both: /, "--cpu", "1");
    refused(/^A cost is the CPUs and the MiB of memory of one worker, both: /, "--max", "2");
    refused(/^Name one kind of work, or give the cost of one worker, not both: /, "node-test", "--cpu", "1", "--memory", "500");
    refused(/^Name one kind of work, or give the cost of one worker, not both: /, "node-test", "tofu");
    refused(/^--cpu is "two": write a number above 0\n$/, "--cpu", "two", "--memory", "500");
    refused(/^--memory is "0": write a number above 0\n$/, "--cpu", "1", "--memory", "0");
    refused(/^--max is "1\.5": write a whole number, 1 or more\n$/, "--cpu", "1", "--memory", "500", "--max", "1.5");
    refused(/^Unknown option '--threads': mise run workers <kind>, or /, "--threads", "4");
    assert.match(command("workers", "large", ["node-test"]).errors, /^MACHINE is "large": write the CPUs and the MiB of free memory/);
});

test("a tool that reads the machine itself gets no number, and the reason", () => {
    const { status, output, errors } = workers("4x3500", "codeql");
    assert.deepEqual([status, output], [1, ""]);
    assert.match(errors, /^codeql gets no number here: the CodeQL action sets `threads` and `ram` from the machine .*\. Leave it as it is\n$/);
});

test("a project asks through mise, with Node as its only tool, and gets the number alone", () => {
    const data = installed({});
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "repository-")));
    writeFileSync(join(folder, "mise.toml"), `[settings]\nexperimental = true\nlockfile = true\n\n[task_config]\nincludes = ["${platformCopy()}/inherited/tasks"]\n\n[tools]\n${node.asked}\n\n[tasks.test]\nrun = "echo node --test --test-concurrency=$(mise run workers node-test)"\n`);
    writeFileSync(join(folder, "mise.lock"), `lockfile_version = 5\n\n${node.lines}`);
    const run = (machine: string, ...args: string[]) => {
        const result = spawnSync("mise", ["run", ...args], { cwd: folder, encoding: "utf8", env: { ...alone(data, folder), MACHINE: machine } });
        return { status: result.status ?? 1, output: result.stdout };
    };
    assert.deepEqual(run("4x3500", "workers", "tofu"), { status: 0, output: "3\n" });
    assert.deepEqual(run("16x3500", "workers", "--cpu", "1", "--memory", "800", "--max", "2"), { status: 0, output: "2\n" });
    // The line that a project writes in a command of its own.
    assert.deepEqual(run("16x3500", "test"), { status: 0, output: "node --test --test-concurrency=5\n" });
    assert.deepEqual(run("2x7000", "test"), { status: 0, output: "node --test --test-concurrency=2\n" });
});

test("check starts as many checks side by side as the machine has room for", () => {
    const env = { PATH: `${miseThatSaysItsWords()}${delimiter}${process.env.PATH}` };
    assert.deepEqual(command("check", "4x3500", [], { env }), { status: 0, output: "mise run --jobs 4 check:*\n", errors: "" });
    assert.deepEqual(command("check", "16x3500", [], { env }), { status: 0, output: "mise run --jobs 6 check:*\n", errors: "" });
    assert.deepEqual(command("check", "2x7000", [], { env }), { status: 0, output: "mise run --jobs 2 check:*\n", errors: "" });
    assert.deepEqual(command("check", "16x16000", [], { env }), { status: 0, output: "mise run --jobs 16 check:*\n", errors: "" });
    // No room for one check: no check starts.
    assert.deepEqual(command("check", "4x900", [], { env }), { status: 1, output: "", errors: "This machine has 298 MiB for work (900 MiB free, less the reserve of 512 MiB and a tenth), and one worker of check needs 400 MiB: free some memory, or run it on a larger machine\n" });
});

test("measure-pages asks for room for one Chrome before it starts anything", () => {
    const folder = mkdtempSync(join(tmpdir(), "site-"));
    writeFileSync(join(folder, "lighthouserc.json"), "{}\n");
    spawnSync("git", ["init", "--quiet"], { cwd: folder });
    spawnSync("git", ["add", "lighthouserc.json"], { cwd: folder });
    const env = { PATH: `${miseThatSaysItsWords()}${delimiter}${process.env.PATH}` };
    assert.deepEqual(command("measure-pages", "4x1500", [], { cwd: folder, env }), { status: 1, output: "", errors: "This machine has 838 MiB for work (1500 MiB free, less the reserve of 512 MiB and a tenth), and one worker of measure-pages needs 1200 MiB: free some memory, or run it on a larger machine\n" });
    // With room, it goes on to the next thing that is missing: the built site.
    assert.match(command("measure-pages", "4x3500", [], { cwd: folder, env }).errors, /^Build the site first: mise run build/);
});
