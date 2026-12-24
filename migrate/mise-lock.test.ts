// What the real mise does when it is asked to lock over an old mise.lock, which step 9 of the migration leans on.
// It was seen with mise 2026.12.8 on 2026-12-24 and written down in a pull request only. The tests of the migration
// use a fake mise, which cannot show any of it. Here the real one locks a repository of two tools, written in this
// file. The locks are text that mise never checks against a download, so their checksums are not real ones.
//
// The first two tests need no network: mise is told that there is none. The third asks the network which version is
// the newest, and is skipped, with the reason, when it gets no answer.
// Not held here: that the packages of a tool that npm brings stay as they were locked. Its lock is 2400 lines.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { alone } from "../lib/fake-platform.ts";
import { lockPlatformsSetting } from "../lib/lock-platforms.ts";

/** One platform of one tool, as `mise lock` writes it. */
const platform = (tool: string, repository: string, version: string, name: string, file: string) =>
    `[tools.${tool}."platforms.${name}"]\nchecksum = "sha256:${(name.length % 10).toString().repeat(64)}"\nurl = "https://github.com/${repository}/releases/download/v${version}/${tool}_${version}_${file}.tar.gz"\n`;
/** One tool, locked at a version for Linux and macOS, as every repository had it until v8. */
const locked = (tool: string, repository: string, asked: string, version: string) => [
    `[[tools.${tool}]]\nversion = "${version}"\nbackend = "aqua:${repository}"\nspecifiers = ["${asked}"]\n`,
    platform(tool, repository, version, "linux-x64", "linux_x64"),
    platform(tool, repository, version, "macos-arm64", "darwin_arm64"),
].join("\n");

// The repository asks for gitleaks by a prefix, and was locked when 8.30.0 was the newest. actionlint left its mise.toml.
const ASKED = "8.30";
const WAS_LOCKED_AT = "8.30.0";
const MISE_TOML = `[settings]\nexperimental = true\nlockfile = true\n${lockPlatformsSetting}\n\n[tools]\ngitleaks = "${ASKED}"\n`;
const GITLEAKS = locked("gitleaks", "gitleaks/gitleaks", ASKED, WAS_LOCKED_AT);
const OLD_LOCK = `lockfile_version = 5\n\n${locked("actionlint", "rhysd/actionlint", "1.7.12", "1.7.12")}\n${GITLEAKS}`;
const linux = (lock: string) => /^\[tools\.gitleaks\."platforms\.linux-x64"\]\n(?:.+\n)+/m.exec(lock)?.[0];

/** Asks the real mise to lock a new repository that has this old lock, or none. `network` lets mise ask the outside. */
function lock(args: string[], old: string | undefined, { network = false } = {}): { status: number; output: string; lock: string } {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "mise-lock-")));
    const data = realpathSync(mkdtempSync(join(tmpdir(), "mise-data-")));
    writeFileSync(join(folder, "mise.toml"), MISE_TOML);
    if (old !== undefined) writeFileSync(join(folder, "mise.lock"), old);
    const { MISE_OFFLINE: _, ...online } = alone(data, folder);
    const result = spawnSync("mise", ["lock", ...args], { cwd: folder, encoding: "utf8", env: network ? online : alone(data, folder) });
    const written = existsSync(join(folder, "mise.lock")) ? readFileSync(join(folder, "mise.lock"), "utf8") : "";
    for (const each of [folder, data]) rmSync(each, { recursive: true, force: true });
    return { status: result.status ?? 1, output: result.stdout + result.stderr, lock: written };
}

test("a plain `mise lock` over the old lock takes away the tool and the platform that left, and keeps the other tool where it was locked", () => {
    const { status, output, lock: now } = lock([], OLD_LOCK);
    assert.equal(status, 0, output);
    assert.doesNotMatch(now, /actionlint/, "the tool that mise.toml no longer names");
    assert.doesNotMatch(now, /macos-arm64/, "the platform that mise.toml no longer names");
    // Not moved to the newest 8.30: a migration upgrades nothing in silence.
    assert.match(now, new RegExp(`^\\[\\[tools\\.gitleaks\\]\\]\\nversion = "${WAS_LOCKED_AT.replaceAll(".", "\\.")}"\\nbackend = "aqua:gitleaks/gitleaks"\\nspecifiers = \\["${ASKED.replaceAll(".", "\\.")}"\\]$`, "m"));
    assert.equal(linux(now), linux(OLD_LOCK), "the download and its checksum are the ones that were locked");
});

test("with `--platform`, `mise lock` keeps the platform that left: so the migration writes the line in mise.toml and asks for a plain lock", () => {
    const { status, output, lock: now } = lock(["--platform", "linux-x64"], OLD_LOCK);
    assert.equal(status, 0, output);
    assert.doesNotMatch(now, /actionlint/);
    assert.match(now, /^\[tools\.gitleaks\."platforms\.macos-arm64"\]$/m);
    assert.equal(linux(now), linux(OLD_LOCK));
});

test("over no lock, `mise lock` takes the version that is the newest today: so the migration never deletes the lock first", (t) => {
    const { status, output, lock: now } = lock([], undefined, { network: true });
    const version = /^\[\[tools\.gitleaks\]\]\nversion = "([^"]+)"/m.exec(now)?.[1];
    // With no answer from the outside mise still ends well, and writes the prefix where the version would be.
    if (status !== 0 || version === undefined || version === ASKED || !/checksum = /.test(now)) {
        return t.skip(`mise got no answer from the network, so nothing is known of a lock from nothing today. It said:\n${output}`);
    }
    assert.match(version, /^8\.30\.\d+$/);
    assert.notEqual(version, WAS_LOCKED_AT, `a lock from nothing gave the version that the old lock had: correct this test, and the words of step 9 in migration.ts`);
    assert.doesNotMatch(now, /macos-arm64/);
});
