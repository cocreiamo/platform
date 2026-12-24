import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runInTest } from "../lib/run-in-test.ts";
import { changedFiles } from "./changed-files.ts";

/** A repository with two commits, and a clone of it that holds no content, as lifecycle.yml makes it. */
function cloneWithoutContent(change: (git: (...args: string[]) => void, folder: string) => void): string {
    const origin = mkdtempSync(join(tmpdir(), "origin-"));
    const inFolder = (cwd: string, ...args: string[]) => {
        const done = runInTest("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd });
        assert.equal(done.status, 0, `git ${args[0]}: ${done.output}`);
    };
    const git = (...args: string[]) => inFolder(origin, ...args);
    git("init", "--quiet", "--initial-branch=main");
    writeFileSync(join(origin, "resources.yaml"), "version: 1\n");
    writeFileSync(join(origin, "old-name.txt"), "the same content, long enough to be found as a rename\n".repeat(20));
    git("add", "--all");
    git("commit", "--quiet", "--message=first");
    change(git, origin);
    git("add", "--all");
    git("commit", "--quiet", "--message=second");
    const clone = mkdtempSync(join(tmpdir(), "clone-"));
    inFolder(origin, "clone", "--quiet", "--no-checkout", "--depth=2", "--filter=blob:none", `file://${origin}`, clone);
    // Nothing more can be fetched, as in the job, which keeps no credential.
    inFolder(clone, "remote", "set-url", "origin", "file:///nowhere");
    return clone;
}

test("names what changed, a renamed file under both its names, without reading any file", () => {
    const clone = cloneWithoutContent((git, folder) => {
        git("mv", "old-name.txt", "new-name.txt");
        writeFileSync(join(folder, "resources.yaml"), "version: 1\ndomain: {}\n");
    });
    assert.deepEqual(changedFiles(clone).sort(), ["new-name.txt", "old-name.txt", "resources.yaml"]);
});
