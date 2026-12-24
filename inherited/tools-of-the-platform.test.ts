// A repository includes the commands of the platform and nothing else of it. Their tools come from mise.lock of the
// platform at the release that the repository follows, so the mise.lock of the repository holds only its own tools,
// and a release of the platform that changes a tool never writes it.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { alone, installed, installedBin, locked, node, platformCopy } from "../lib/fake-platform.ts";
import { runInTest } from "../lib/run-in-test.ts";

const [actionlint, gitleaks, zizmor, reuse] = ["actionlint", "gitleaks", "zizmor", '"pipx:reuse"'].map((tool) => locked(tool).version) as [string, string, string, string];
const data = installed({ actionlint: [actionlint, "0.0.1"], gitleaks: [gitleaks], zizmor: [zizmor] });

/** A repository that follows the platform in this folder, with Node as its only tool, locked. */
function repository(platform: string) {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "repository-")));
    // Without the signature of the person: its program is not one that a command finds.
    const git = (...args: string[]) => runInTest("git", ["-c", "user.name=Somebody", "-c", "user.email=somebody@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: folder });
    let followed = platform;
    const follow = (release: string) => {
        followed = release;
        writeFileSync(join(folder, "mise.toml"), `[settings]\nexperimental = true\nlockfile = true\n\n[task_config]\nincludes = ["${release}/inherited/tasks"]\n\n[tools]\n${node.asked}\n`);
        git("add", "mise.toml");
        git("commit", "--quiet", "--message", "chore: follow a release of the platform");
    };
    mkdirSync(join(folder, ".github/workflows"), { recursive: true });
    writeFileSync(join(folder, ".github/workflows/lifecycle.yml"), "name: lifecycle\non: [pull_request]\npermissions: {}\njobs: {}\n");
    writeFileSync(join(folder, "mise.lock"), `lockfile_version = 5\n\n${node.lines}`);
    git("init", "--quiet");
    git("add", ".");
    follow(platform);
    return {
        follow,
        lock: () => readFileSync(join(folder, "mise.lock"), "utf8"),
        changed: () => git("status", "--porcelain").stdout,
        /** Runs the checks that need a tool, and the one that reads mise.lock. check:shape is left out: it asks for a release, by its commit. */
        check(): { status: number; output: string } {
            installedBin(data, followed, "pipx:reuse", "reuse");
            const { status, output } = runInTest("mise", ["run", "check:workflows", ":::", "check:secrets", ":::", "check:tools", ":::", "check:licences"], { cwd: folder, env: alone(data, folder) });
            return { status, output };
        },
        said: (tool: string, version: string) => new RegExp(` ${tool} ${version.replaceAll(".", "\\.")} in ${folder}$`, "m"),
    };
}

test("a repository with only its own tools passes the checks, each tool of the platform runs in its folder, and its mise.lock names none of them", () => {
    const project = repository(platformCopy());
    const { status, output } = project.check();
    assert.equal(status, 0, output);
    assert.match(output, project.said("actionlint", actionlint));
    assert.match(output, project.said("zizmor", zizmor));
    assert.match(output, project.said("gitleaks", gitleaks));
    // The licences are checked by the reuse of the platform: the repository defines no command for it.
    assert.match(output, project.said("reuse", `${reuse} lint`));
    assert.doesNotMatch(project.lock(), /actionlint|committed|gitleaks|zizmor|lhci|cloudflared|java|reuse|python|\buv\b/);
    assert.equal(project.changed(), "");
});

test("a repository that moves to a release with another version of a tool runs that version, and its mise.lock stays as it was", () => {
    const project = repository(platformCopy());
    const before = project.lock();
    project.follow(platformCopy("0.0.1"));
    const { status, output } = project.check();
    assert.equal(status, 0, output);
    assert.match(output, project.said("actionlint", "0.0.1"));
    assert.equal(project.lock(), before);
    assert.equal(project.changed(), "");
});
