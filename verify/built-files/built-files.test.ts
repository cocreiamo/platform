import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { keep } from "./built-files.ts";

function project(): string {
    const folder = mkdtempSync(join(tmpdir(), "built-"));
    mkdirSync(join(folder, "www/_site"), { recursive: true });
    writeFileSync(join(folder, "www/_site/index.html"), "home");
    writeFileSync(join(folder, "www/_site/.hidden"), "kept");
    return folder;
}

test("keeps each folder under the name of what publishes it, hidden files too", () => {
    const from = project();
    const out = join(mkdtempSync(join(tmpdir(), "out-")), "built");
    keep({ site: "www/_site" }, from, out);
    assert.equal(readFileSync(join(out, "site/index.html"), "utf8"), "home");
    assert.equal(readFileSync(join(out, "site/.hidden"), "utf8"), "kept");
});

test("stops for a folder that is missing, outside the project, or badly named", () => {
    const from = project();
    const out = join(mkdtempSync(join(tmpdir(), "out-")), "built");
    assert.throws(() => keep({ site: "_site" }, from, out), /wrote no folder _site/);
    symlinkSync(tmpdir(), join(from, "link"));
    assert.throws(() => keep({ site: "link" }, from, out), /outside the project/);
    assert.throws(() => keep({ "../x": "www/_site" }, from, out), /not the name/);
});
