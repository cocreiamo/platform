import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { foldersWith } from "./projects.ts";
import { runInTest } from "../lib/run-in-test.ts";

/** A git repository with these files; only those of `tracked` are known to git. */
function repository(files: string[], tracked = files): string {
    const folder = mkdtempSync(join(tmpdir(), "projects-"));
    runInTest("git", ["init", "--quiet"], { cwd: folder });
    for (const path of files) {
        mkdirSync(dirname(join(folder, path)), { recursive: true });
        writeFileSync(join(folder, path), "{}\n");
    }
    if (tracked.length > 0) runInTest("git", ["add", "--", ...tracked], { cwd: folder });
    return folder;
}

function found(file: string, files: string[], tracked = files): string[] {
    const folder = repository(files, tracked);
    try {
        return foldersWith(file, folder);
    } finally {
        rmSync(folder, { recursive: true });
    }
}

test("a repository with one project at its root has one folder, the root", () => {
    assert.deepEqual(found("package-lock.json", ["package-lock.json", "src/index.ts"]), ["."]);
});

test("a repository with its projects in folders has a folder for each that holds the file", () => {
    assert.deepEqual(found("lighthouserc.json", ["www/lighthouserc.json", "shop/lighthouserc.json", "api/package-lock.json", "mise.toml"]), ["shop", "www"]);
});

test("the root and the folders can both hold it", () => {
    assert.deepEqual(found("package-lock.json", ["package-lock.json", "www/package-lock.json"]), [".", "www"]);
});

test("a folder inside a project is not a project", () => {
    // What a project keeps deeper is its own: an example, a fixture, a package of somebody else.
    assert.deepEqual(found("package-lock.json", ["www/package-lock.json", "www/tests/fixture/package-lock.json", "www/node_modules/a/package-lock.json"]), ["www"]);
});

test("a file that git does not track makes no project", () => {
    assert.deepEqual(found("package-lock.json", ["www/package-lock.json", "scratch/package-lock.json"], ["www/package-lock.json"]), ["www"]);
});

test("a repository without the file has no folder", () => {
    assert.deepEqual(found("lighthouserc.json", ["README.md"]), []);
});
