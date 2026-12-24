import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { alone, installed, locked, offeringCopy, platformCopy } from "./fake-platform.ts";

const actionlint = locked("actionlint").version;

/**
 * Asks a platform for a program, from a folder that is not the platform, as a command does in a project. With
 * `offering`, for a program of the repository in that folder, which is not the platform either.
 */
function ask(platform: string, data: string, program: string, offering?: string): { status: number; output: string } {
    const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), "project-")));
    const script = `const { tool } = await import(process.argv[1]); const { task } = await import(process.argv[2]); await task(() => console.log(tool(process.argv[3], process.argv[3], process.argv[4])));`;
    const result = spawnSync("node", ["--input-type=module", "-e", script, join(platform, "lib/tool.ts"), join(platform, "lib/task.ts"), program, ...(offering === undefined ? [] : [offering])], { cwd: elsewhere, encoding: "utf8", env: alone(data, elsewhere) });
    return { status: result.status ?? 1, output: result.stdout + result.stderr };
}

test("a program comes from the platform that the command is part of, at the version of its mise.lock", () => {
    const data = installed({ actionlint: [actionlint, "0.0.1"] });
    assert.deepEqual(ask(platformCopy(), data, "actionlint"), { status: 0, output: `${join(data, "installs/actionlint", actionlint, "actionlint")}\n` });
    assert.deepEqual(ask(platformCopy("0.0.1"), data, "actionlint"), { status: 0, output: `${join(data, "installs/actionlint/0.0.1/actionlint")}\n` });
});

test("a tool that is not installed is installed from mise.lock of the platform; when that fails, one line says which tool and where", () => {
    const platform = platformCopy();
    // Nothing is installed here, and there is no network.
    const { status, output } = ask(platform, installed({}), "actionlint");
    assert.equal(status, 1, output);
    assert.ok(output.startsWith(`mise could not install actionlint, a tool of the platform in ${platform}:\n`), output);
});

test("a program that no tool of the platform brings fails, and is never taken from the computer", () => {
    // git is on every computer, and is no tool of the platform.
    const { status, output } = ask(platformCopy(), installed({}), "git");
    assert.equal(status, 1, output);
    assert.match(output, /^mise could not install git, a tool of the platform in /);
});

test("a program of a repository that offers commands comes from the mise.lock of that repository, not from the one of the platform", () => {
    const data = installed({ actionlint: [actionlint, "0.0.1"] });
    assert.deepEqual(ask(platformCopy(), data, "actionlint", offeringCopy("0.0.1")), { status: 0, output: `${join(data, "installs/actionlint/0.0.1/actionlint")}\n` });
});

test("a tool of that repository that cannot be installed fails with one line that names its folder", () => {
    const offering = offeringCopy("0.0.1");
    const { status, output } = ask(platformCopy(), installed({}), "actionlint", offering);
    assert.equal(status, 1, output);
    assert.ok(output.startsWith(`mise could not install actionlint, a tool of the repository in ${offering}:\n`), output);
});

test("a program that the platform locks and that repository does not is not given to it", () => {
    const { status, output } = ask(platformCopy(), installed({ gitleaks: [locked("gitleaks").version] }), "gitleaks", offeringCopy("0.0.1"));
    assert.equal(status, 1, output);
    assert.match(output, /^mise could not install gitleaks, a tool of the repository in /);
});
