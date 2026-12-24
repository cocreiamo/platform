import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const task = join(import.meta.dirname, "tasks/check/tools.ts");

// The Node of this repository, as its mise.toml asks for it and its mise.lock records it: the test needs no network.
const node = /^node = (".*")$/m.exec(readFileSync(join(import.meta.dirname, "../mise.toml"), "utf8"))![1]!;
const nodeLocked = /^\[\[tools\.node\]\]\n[^]*?(?=^\[\[)/m.exec(readFileSync(join(import.meta.dirname, "../mise.lock"), "utf8"))![0];

// One tool, locked for the platforms the check names, as `mise lock` writes it.
const entry = (version: string, platforms: Record<string, string>) =>
    [
        `[[tools.gitleaks]]\nversion = "${version}"\nbackend = "aqua:gitleaks/gitleaks"\nspecifiers = ["${version}"]\n`,
        ...Object.entries(platforms).map(([platform, file]) =>
            `[tools.gitleaks."platforms.${platform}"]\nchecksum = "sha256:${"0".repeat(64)}"\nurl = "https://github.com/gitleaks/gitleaks/releases/download/v${version}/gitleaks_${version}_${file}.tar.gz"\n`),
    ].join("\n");
// The platforms that lib/lock-platforms.ts declares: Linux alone.
const declared = { "linux-x64": "linux_x64" };
const withMacos = { ...declared, "macos-arm64": "darwin_arm64" };

/** Runs the check in a new repository with these tools beside Node and, when given, this mise.lock of theirs. */
function check(tools: string, lock?: string, rewritten?: string, withNode = true): { status: number; output: string } {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "check-tools-")));
    const written = (text: string) => `lockfile_version = 5\n\n${text}\n${withNode ? nodeLocked : ""}`;
    writeFileSync(join(folder, "mise.toml"), `[tools]\n${tools}\n${withNode ? `node = ${node}\n` : ""}`);
    if (lock !== undefined) writeFileSync(join(folder, "mise.lock"), written(lock));
    spawnSync("git", ["init", "--quiet"], { cwd: folder });
    spawnSync("git", ["add", "."], { cwd: folder });
    if (rewritten !== undefined) writeFileSync(join(folder, "mise.lock"), written(rewritten));
    const result = spawnSync("node", [task], { cwd: folder, encoding: "utf8", env: { ...process.env, MISE_TRUSTED_CONFIG_PATHS: folder, MISE_GLOBAL_CONFIG_FILE: join(folder, "global.toml"), GITHUB_ACTIONS: "" } });
    return { status: result.status ?? 1, output: result.stdout + result.stderr };
}

test("a lock with every tool, for the platforms that are declared, passes", () => {
    const { status, output } = check(`gitleaks = "8.30.1"`, entry("8.30.1", declared));
    assert.equal(status, 0, output);
});

test("a lock behind mise.toml fails, and says how to write it again", () => {
    const { status, output } = check(`gitleaks = "8.30.2"`, entry("8.30.1", declared));
    assert.equal(status, 1, output);
    assert.match(output, /run `mise --cd \. lock --platform linux-x64`/);
});

test("a lock without a declared platform fails", () => {
    const { status, output } = check(`gitleaks = "8.30.1"`, entry("8.30.1", { "macos-arm64": "darwin_arm64" }));
    assert.equal(status, 1, output);
});

test("a lock that still holds a platform no longer declared passes: the next `mise lock` takes it out", () => {
    // What a repository has between the release that declares Linux alone and its own next lock (mise 2026.12.8).
    const { status, output } = check(`gitleaks = "8.30.1"`, entry("8.30.1", withMacos));
    assert.equal(status, 0, output);
});

test("no lock fails", () => {
    const { status, output } = check(`gitleaks = "8.30.1"`);
    assert.equal(status, 1, output);
});

test("a lock that mise wrote again and nobody committed fails", () => {
    const { status, output } = check(`gitleaks = "8.30.2"`, entry("8.30.1", declared), entry("8.30.2", declared));
    assert.equal(status, 1, output);
    assert.match(output, /mise wrote mise\.lock: commit it/);
});

test("a repository that names no Node fails, and says to add it: the inherited commands run on it", () => {
    const { status, output } = check(`gitleaks = "8.30.1"`, entry("8.30.1", declared), undefined, false);
    assert.equal(status, 1, output);
    assert.match(output, /^mise\.toml names no Node, and the inherited commands run on it: add `node = "<version>"` to its `\[tools\]`/m);
});
