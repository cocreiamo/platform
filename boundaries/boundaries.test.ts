import assert from "node:assert/strict";
import { test } from "node:test";
import { aboveCeiling, crossings, duplicatedNames, notShared, type Source } from "./boundaries.ts";

const files = (texts: Record<string, string>): Source[] => Object.entries(texts).map(([path, text]) => ({ path, text }));
const none = {};

test("an import inside a folder, and one to lib/ or inherited/, crosses nothing", () => {
    assert.deepEqual(crossings(files({
        "publish/site/publish.ts": `import { served } from "../served.ts";\nimport { run } from "../../lib/run.ts";\nimport { ours } from "../../inherited/hermetic.ts";\nimport { join } from "node:path";\nimport { parse } from "yaml";\n`,
        "publish/served.ts": "",
        "lib/run.ts": "",
        "inherited/hermetic.ts": `import { run } from "../lib/run.ts";\n`,
    }), none), []);
});

test("an import from one folder into another fails, with the file, the line and the two ways out", () => {
    assert.deepEqual(crossings(files({ "publish/site/publish.ts": `import { run } from "../../lib/run.ts";\nimport { request } from "../../provide/request.ts";\n`, "provide/request.ts": "", "lib/run.ts": "" }), none), [
        "publish/site/publish.ts:2: publish/ imports provide/request.ts. A folder imports only lib/ and inherited/: move what the two share to lib/, or write `\"publish -> provide\": \"<why>\"` among the links of boundaries/links.ts",
    ]);
});

test("every way of naming a file is read: export from, a type, an import that waits, one that spans lines", () => {
    const from = (line: string) => crossings(files({ "release/release.ts": line, "migrate/migration.ts": "" }), none).length;
    assert.equal(from(`export { NODE } from "../migrate/migration.ts";\n`), 1);
    assert.equal(from(`import type { Files } from "../migrate/migration.ts";\n`), 1);
    assert.equal(from(`const { NODE } = await import("../migrate/migration.ts");\n`), 1);
    assert.equal(from(`import {\n    NODE,\n    breakingReleases,\n} from "../migrate/migration.ts";\n`), 1);
    assert.equal(from(`import "../migrate/migration.ts";\n`), 1);
    // Words in a comment or a message import nothing.
    assert.equal(from(`// see ../migrate/migration.ts\n// import "../migrate/migration.ts";\nconst told = "read ../migrate/migration.ts";\n`), 0);
    // Nor does the text of a file that a test writes.
    assert.equal(from('const files = { "a.ts": `import { NODE } from "../migrate/migration.ts";\\n`, "b.ts": `await import("../migrate/migration.ts");` };\n'), 0);
});

test("a link that is written with its reason passes, tests included", () => {
    const sources = files({ "release/platform.ts": `import { NODE } from "../migrate/migration.ts";\n`, "release/asked.test.ts": `import { made } from "../migrate/fixtures.ts";\n`, "migrate/migration.ts": "", "migrate/fixtures.ts": "" });
    assert.deepEqual(crossings(sources, { "release -> migrate": "a major release must have its migration" }), []);
    // The link has a direction.
    assert.equal(crossings(sources, { "migrate -> release": "the wrong way" }).length, 3);
});

test("a link that no import uses any more, or that has no reason, fails", () => {
    assert.deepEqual(crossings(files({ "release/platform.ts": "" }), { "release -> migrate": "a major release must have its migration" }), [
        'boundaries/links.ts names the link "release -> migrate", and release/ imports nothing of migrate/ any more: take the line away',
    ]);
    assert.deepEqual(crossings(files({ "release/platform.ts": `import { NODE } from "../migrate/migration.ts";\n`, "migrate/migration.ts": "" }), { "release -> migrate": " " }), [
        'boundaries/links.ts names the link "release -> migrate" with no reason: write why release/ needs migrate/',
    ]);
});

test("a module of lib/ that one folder uses is not shared: it belongs to that folder", () => {
    const sources = files({
        "lib/run.ts": "",
        "lib/github.ts": "",
        "lib/fake-github.ts": `import type { Ask } from "./github.ts";\n`,
        "lib/github.test.ts": `import { github } from "./github.ts";\n`,
        "lib/unused.ts": "",
        "update/copies.ts": `import { github } from "../lib/github.ts";\nimport { run } from "../lib/run.ts";\n`,
        "update/copies.test.ts": `import { fakeGitHub } from "../lib/fake-github.ts";\n`,
        "publish/site/publish.ts": `import { run } from "../../lib/run.ts";\n`,
    });
    assert.deepEqual(notShared(sources), [
        "lib/fake-github.ts is imported by update/ alone: lib/ is what two folders share, so it belongs in update/",
        "lib/github.ts is imported by update/ alone: lib/ is what two folders share, so it belongs in update/",
        "lib/unused.ts is imported by no folder: lib/ is what two folders share, so take it away",
    ]);
});

test("a function name declared in two files is counted once, with its files; tests and inner functions are not", () => {
    const found = duplicatedNames(files({
        "claims/claims.ts": `const isCommit = (ref: string) => /^[0-9a-f]{40}$/.test(ref);\nexport function verdict(): void {}\n`,
        "inherited/shape.ts": `export const isCommit = (ref: string) => /^[0-9a-f]{40}$/.test(ref);\nexport async function lost(): Promise<void> {\n    const verdict = () => 1;\n    function inner(): void {}\n}\n`,
        "update/roll-out.ts": `function inner(): void {}\nexport function* each(): Generator<number> {}\nconst LIMIT = 5;\nconst limit = LIMIT;\n`,
        "update/copies.ts": `const each = async (one: string) => one;\nconst LIMIT = 5;\n`,
        "publish/site/publish.test.ts": `function pretendSite(): void {}\nconst isCommit = () => true;\n`,
        "publish/wordpress-theme/publish.test.ts": `function pretendSite(): void {}\n`,
    }));
    assert.deepEqual(found, new Map([["each", ["update/copies.ts", "update/roll-out.ts"]], ["isCommit", ["claims/claims.ts", "inherited/shape.ts"]]]));
});

test("the count of such names may not rise above the ceiling; at it or below it nothing is said", () => {
    const sources = files({ "claims/claims.ts": "function isCommit(): void {}\nfunction sha256(): void {}\n", "inherited/shape.ts": "function isCommit(): void {}\nfunction sha256(): void {}\n" });
    assert.deepEqual(aboveCeiling(sources, 2), []);
    assert.deepEqual(aboveCeiling(sources, 3), []);
    const said = aboveCeiling(sources, 1);
    assert.match(said[0]!, /^2 function names are declared in more than one file, and the ceiling of boundaries\/links\.ts is 1: the ceiling does not rise\./);
    assert.deepEqual(said.slice(1), ["  isCommit: claims/claims.ts, inherited/shape.ts", "  sha256: claims/claims.ts, inherited/shape.ts"]);
});
