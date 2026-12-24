// One environment, in a whole repository: `mise run ci` starts the commands of a project with the tools that a lock
// names and the listed programs of the machine (lib/of-the-machine.ts), on a computer as in a job. A command that
// leans on another program of the machine fails here first, and is told what to write.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { alone, installed, node, platformCopy } from "../lib/fake-platform.ts";
import { runInTest } from "../lib/run-in-test.ts";

const platform = platformCopy();
const data = installed({});

/** A folder of programs that this machine happens to have, in front of everything on the PATH of the person. */
function ofThisMachine(...names: string[]): string {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "of-this-machine-")));
    for (const name of names) {
        writeFileSync(join(folder, name), `#!/bin/sh\necho "the ${name} of this machine ran"\n`);
        chmodSync(join(folder, name), 0o755);
    }
    return folder;
}

/** A repository that follows the platform, with Node as its only tool, and these commands of its own. */
function repository(tasks: string) {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "repository-")));
    mkdirSync(join(folder, ".github/workflows"), { recursive: true });
    writeFileSync(join(folder, "mise.toml"), `[settings]\nexperimental = true\nlockfile = true\n\n[task_config]\nincludes = ["${platform}/inherited/tasks"]\n\n[tools]\n${node.asked}\n\n${tasks}\n`);
    writeFileSync(join(folder, "mise.lock"), `lockfile_version = 5\n\n${node.lines}`);
    runInTest("git", ["init", "--quiet"], { cwd: folder });
    return (machine: string, ...command: string[]): { status: number; output: string } => {
        return runInTest("mise", ["run", ...command], { cwd: folder, env: { ...alone(data, folder), PATH: [machine, process.env.PATH].join(delimiter) } });
    };
}

test("a command of a project that calls a program of the machine outside the list fails, with the program and what to write", () => {
    const ci = repository('[tasks.build]\nrun = "jq --version"');
    const { status, output } = ci(ofThisMachine("jq"), "ci", "build");
    assert.equal(status, 1, output);
    assert.doesNotMatch(output, /the jq of this machine ran/);
    // The shell names the program, and the line after it says what to write.
    assert.match(output, /jq: (?:command )?not found/);
    assert.match(output, /build failed\. It ended with 127: a shell did not find a program/);
    assert.match(output, /add it to `\[tools\]` of mise\.toml and run `mise lock`/);
    assert.match(output, /lib\/of-the-machine\.json of cocreiamo\/platform/);
});

test("the same for sudo and apt-get: nothing is installed on the machine by a command", () => {
    for (const program of ["sudo", "apt-get"]) {
        const { status, output } = repository(`[tasks.build]\nrun = "${program} install something"`)(ofThisMachine(program), "ci", "build");
        assert.equal(status, 1, output);
        assert.doesNotMatch(output, /of this machine ran/);
        assert.match(output, new RegExp(`${program}: (?:command )?not found`));
    }
});

test("a command of a project finds its locked tools and the listed programs of the machine", () => {
    const ci = repository('[tasks.build]\nrun = "node --version && git --version && tar --version | head -n 1 && echo built"');
    const { status, output } = ci(ofThisMachine("jq"), "ci", "build");
    assert.equal(status, 0, output);
    assert.match(output, /^built$/m);
});

test("a command that fails for another reason is not told about programs", () => {
    const { status, output } = repository('[tasks.build]\nrun = "exit 3"')(ofThisMachine(), "ci", "build");
    assert.equal(status, 1, output);
    assert.match(output, /build failed$/m);
    assert.doesNotMatch(output, /did not find a program/);
});

test("`mise run check` starts the checks of a project the same way", () => {
    const check = repository('[tasks."check:own"]\nrun = "jq --version"');
    const { status, output } = check(ofThisMachine("jq"), "check");
    assert.notEqual(status, 0, output);
    assert.doesNotMatch(output, /the jq of this machine ran/);
    assert.match(output, /jq: (?:command )?not found/);
});
