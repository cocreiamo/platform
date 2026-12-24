// A repository of ours offers commands to others as the platform does: a repository includes its folder of commands
// at a commit, and mise fetches it whole. A command there cannot import lib/tool.ts of the platform, so it asks the
// inherited command `tool` for each program, by the folder it is in. These tests play the three repositories.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { alone, installed, locked, node, offeringCopy, platformCopy } from "../lib/fake-platform.ts";

const actionlint = locked("actionlint").version;
const data = installed({ actionlint: [actionlint, "0.0.1"] });

// The whole of what a command of that repository writes to get a tool: one call, with the folder it was fetched in.
const speak = `#!/usr/bin/env node
//MISE description="Runs the actionlint of the repository that offers this command"
import { spawnSync } from "node:child_process";
import { join } from "node:path";
const asked = spawnSync("mise", ["run", "tool", join(import.meta.dirname, ".."), "actionlint"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
if (asked.status !== 0) process.exit(1);
process.exit(spawnSync(asked.stdout.trim(), [], { stdio: "inherit" }).status ?? 1);
`;

/** The repository that offers a command, `speak`, and locks this version of actionlint for it. */
function offering(version: string): string {
    const folder = offeringCopy(version);
    mkdirSync(join(folder, "mise-tasks"));
    writeFileSync(join(folder, "mise-tasks/speak.ts"), speak);
    chmodSync(join(folder, "mise-tasks/speak.ts"), 0o755);
    return folder;
}

/** A repository that includes the commands of the platform and those of the other repository, with Node as its only tool. */
function repository(platform: string, other: string) {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "repository-")));
    writeFileSync(join(folder, "mise.toml"), `[settings]\nexperimental = true\nlockfile = true\n\n[task_config]\nincludes = ["${platform}/inherited/tasks", "${other}/mise-tasks"]\n\n[tools]\n${node.asked}\n`);
    writeFileSync(join(folder, "mise.lock"), `lockfile_version = 5\n\n${node.lines}`);
    return {
        folder,
        lock: () => readFileSync(join(folder, "mise.lock"), "utf8"),
        run(...args: string[]): { status: number; output: string; errors: string } {
            const result = spawnSync("mise", ["run", ...args], { cwd: folder, encoding: "utf8", env: alone(data, folder) });
            return { status: result.status ?? 1, output: result.stdout, errors: result.stderr };
        },
    };
}

test("a command of another repository runs the tool that its own repository locks, and the repository that runs it names none", () => {
    const project = repository(platformCopy(), offering("0.0.1"));
    const before = project.lock();
    const { status, output, errors } = project.run("speak");
    assert.equal(status, 0, errors);
    // Not the actionlint of the platform, which is installed too.
    assert.equal(output, `actionlint 0.0.1 in ${project.folder}\n`);
    assert.equal(project.lock(), before);
});

test("the command writes the path of the program to the output, and nothing else", () => {
    const { status, output, errors } = repository(platformCopy(), offering("0.0.1")).run("tool", offeringCopy("0.0.1"), "actionlint");
    assert.equal(status, 0, errors);
    assert.equal(output, `${join(data, "installs/actionlint/0.0.1/actionlint")}\n`);
});

test("a tool that the lock of that repository cannot give ends the command with one line that names the folder", () => {
    // 0.0.2 is installed nowhere, and there is no network.
    const other = offering("0.0.2");
    const { status, output, errors } = repository(platformCopy(), other).run("speak");
    assert.equal(status, 1, output + errors);
    assert.match(errors, new RegExp(`^mise could not install actionlint, a tool of the repository in ${other}:$`, "m"));
});

test("a wrong request is refused with what to write", () => {
    const project = repository(platformCopy(), offering("0.0.1"));
    for (const [args, said] of [
        [[], /^Name the folder of the repository that locks the tool, and the program: mise run tool <folder> <program> \[<tool>\]$/m],
        [["mise-tasks/..", "actionlint"], /^mise-tasks\/\.\. is not a whole path, from the root: mise run tool /m],
        [[project.folder + "/nowhere", "actionlint"], /nowhere has no mise\.toml and no mise\.lock: a repository that offers commands names its tools in mise\.toml/],
    ] as const) {
        const { status, output, errors } = project.run("tool", ...args);
        assert.equal(status, 1, output + errors);
        assert.equal(output, "");
        assert.match(errors, said);
    }
});
