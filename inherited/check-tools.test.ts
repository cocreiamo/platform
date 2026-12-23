import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const task = join(import.meta.dirname, "tasks/check/tools.ts");

// One tool, locked for the platforms the check names, as `mise lock` writes it.
const entry = (version: string, platforms: Record<string, string>) =>
    [
        `[[tools.gitleaks]]\nversion = "${version}"\nbackend = "aqua:gitleaks/gitleaks"\nspecifiers = ["${version}"]\n`,
        ...Object.entries(platforms).map(([platform, file]) =>
            `[tools.gitleaks."platforms.${platform}"]\nchecksum = "sha256:${"0".repeat(64)}"\nurl = "https://github.com/gitleaks/gitleaks/releases/download/v${version}/gitleaks_${version}_${file}.tar.gz"\n`),
    ].join("\n");
const both = { "linux-x64": "linux_x64", "macos-arm64": "darwin_arm64" };

/** Runs the check in a new repository with this mise.toml and, when given, this mise.lock. */
function check(tools: string, lock?: string, rewritten?: string): { status: number; output: string } {
    const folder = mkdtempSync(join(tmpdir(), "check-tools-"));
    writeFileSync(join(folder, "mise.toml"), `[tools]\n${tools}\n`);
    if (lock !== undefined) writeFileSync(join(folder, "mise.lock"), `lockfile_version = 5\n\n${lock}`);
    spawnSync("git", ["init", "--quiet"], { cwd: folder });
    spawnSync("git", ["add", "."], { cwd: folder });
    if (rewritten !== undefined) writeFileSync(join(folder, "mise.lock"), `lockfile_version = 5\n\n${rewritten}`);
    const result = spawnSync("node", [task], { cwd: folder, encoding: "utf8", env: { ...process.env, MISE_TRUSTED_CONFIG_PATHS: folder, MISE_GLOBAL_CONFIG_FILE: join(folder, "global.toml"), GITHUB_ACTIONS: "" } });
    return { status: result.status ?? 1, output: result.stdout + result.stderr };
}

test("a lock with every tool, for Linux and macOS, passes", () => {
    const { status, output } = check(`gitleaks = "8.30.1"`, entry("8.30.1", both));
    assert.equal(status, 0, output);
});

test("a lock behind mise.toml fails, and says how to write it again", () => {
    const { status, output } = check(`gitleaks = "8.30.2"`, entry("8.30.1", both));
    assert.equal(status, 1, output);
    assert.match(output, /run `mise --cd \. lock --platform linux-x64,macos-arm64`/);
});

test("a lock without macOS fails", () => {
    const { status, output } = check(`gitleaks = "8.30.1"`, entry("8.30.1", { "linux-x64": "linux_x64" }));
    assert.equal(status, 1, output);
});

test("no lock fails", () => {
    const { status, output } = check(`gitleaks = "8.30.1"`);
    assert.equal(status, 1, output);
});

test("a lock that mise wrote again and nobody committed fails", () => {
    const { status, output } = check(`gitleaks = "8.30.2"`, entry("8.30.1", both), entry("8.30.2", both));
    assert.equal(status, 1, output);
    assert.match(output, /mise wrote mise\.lock: commit it/);
});
