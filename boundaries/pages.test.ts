// The pages of the folders point to each other and to the code: the root README is an index, and each subject is
// told beside its code. A file that moves leaves a link behind, so every link of ours to a file of this repository
// is followed here, and an anchor is looked for among the headings of the page it names.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { ours } from "../inherited/hermetic.ts";

const root = join(import.meta.dirname, "..");
const pages = ours(root).filter((path) => path.endsWith(".md"));

/** The anchor that GitHub gives a heading: lower case, no punctuation, a hyphen for each space. */
const anchorOf = (heading: string) => heading.trim().toLowerCase().replace(/[^\w\- ]/g, "").replaceAll(" ", "-");
const anchorsOf = (text: string) => [...text.matchAll(/^#+ (.+)$/gm)].map((match) => anchorOf(match[1]!));

test("every link of a page to a file of this repository leads to it, and every anchor to a heading", () => {
    assert.ok(pages.includes("README.md") && pages.includes("inherited/README.md"), "the pages were not read");
    const lost: string[] = [];
    for (const page of pages) {
        const text = readFileSync(join(root, page), "utf8");
        for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
            if (/^[a-z]+:/.test(target!)) continue;
            const [path = "", anchor] = target!.split("#");
            const file = path === "" ? page : join(dirname(page), path);
            if (!existsSync(join(root, file))) lost.push(`${page}: ${target} names no file`);
            else if (anchor && file.endsWith(".md") && !anchorsOf(readFileSync(join(root, file), "utf8")).includes(anchor)) lost.push(`${page}: ${target} names no heading of ${file}`);
        }
    }
    assert.deepEqual(lost, []);
});

test("each subject that left the root README has its page, and the root README points to it", () => {
    const index = readFileSync(join(root, "README.md"), "utf8");
    for (const page of ["job-image/README.md", "lifecycle/README.md", "publish/README.md", "migrate/README.md", "release/README.md", "update/README.md", "cache/README.md", "inherited/README.md", "runner-node/README.md"]) {
        assert.ok(index.includes(`(${page})`), `README.md does not point to ${page}`);
    }
    const inherited = readFileSync(join(root, "inherited/README.md"), "utf8");
    for (const page of ["shape.md", "hermetic.md", "elastic.md", "tools.md", "ci.md", "dependency-updates.md"]) assert.ok(inherited.includes(`(${page})`), `inherited/README.md does not point to ${page}`);
});
