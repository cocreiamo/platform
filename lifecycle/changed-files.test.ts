import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { run } from "../lib/run.ts";
import { changedFiles } from "./changed-files.ts";

/** A repository with two commits, and a clone of it that holds no content, as lifecycle.yml makes it. */
function cloneWithoutContent(change: (git: (...args: string[]) => void, folder: string) => void): string {
    const origin = mkdtempSync(join(tmpdir(), "origin-"));
    const git = (...args: string[]) => void run("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: origin, capture: true });
    git("init", "--quiet", "--initial-branch=main");
    writeFileSync(join(origin, "resources.yaml"), "version: 1\n");
    writeFileSync(join(origin, "old-name.txt"), "the same content, long enough to be found as a rename\n".repeat(20));
    git("add", "--all");
    git("commit", "--quiet", "--message=first");
    change(git, origin);
    git("add", "--all");
    git("commit", "--quiet", "--message=second");
    const clone = mkdtempSync(join(tmpdir(), "clone-"));
    run("git", ["clone", "--quiet", "--no-checkout", "--depth=2", "--filter=blob:none", `file://${origin}`, clone], { capture: true });
    // Nothing more can be fetched, as in the job, which keeps no credential.
    run("git", ["remote", "set-url", "origin", "file:///nowhere"], { cwd: clone });
    return clone;
}

test("names what changed, a renamed file under both its names, without reading any file", () => {
    const clone = cloneWithoutContent((git, folder) => {
        git("mv", "old-name.txt", "new-name.txt");
        writeFileSync(join(folder, "resources.yaml"), "version: 1\ndomain: {}\n");
    });
    assert.deepEqual(changedFiles(clone).sort(), ["new-name.txt", "old-name.txt", "resources.yaml"]);
});
