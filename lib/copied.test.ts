import assert from "node:assert/strict";
import { test } from "node:test";
import { copiedPatterns } from "./copied.ts";

const matches = (text: string, folder: string, path: string) => copiedPatterns(text, folder).some((each) => new RegExp(each).test(path));

test("a folder covers what is inside it, and nothing beside it", () => {
    assert.ok(matches("modules/memory/adapters/cognee/", ".", "modules/memory/adapters/cognee/pyproject.toml"));
    assert.ok(!matches("modules/memory/adapters/cognee/", ".", "modules/memory/adapters/cognee-ours/a.py"));
    assert.ok(!matches("modules/memory/adapters/cognee/", ".", "modules/memory/adapters/cognee"));
});

test("a pattern counts from the folder of its file, as in a repository copied into another", () => {
    assert.ok(matches("modules/memory/adapters/cognee/", "anima", "anima/modules/memory/adapters/cognee/a.py"));
    assert.ok(!matches("modules/memory/adapters/cognee/", "anima", "modules/memory/adapters/cognee/a.py"));
});

test("* stays within a name and ** crosses folders", () => {
    assert.ok(matches("modules/*/adapters/*/", ".", "modules/memory/adapters/cognee/a.py"));
    assert.ok(!matches("modules/*/adapters/*/", ".", "modules/memory/x/adapters/cognee/a.py"));
    assert.ok(matches("**/vendor/", ".", "a/b/vendor/c.js"));
    assert.ok(matches("**/vendor/", ".", "vendor/c.js"));
});

test("a name without a final slash is a file or a folder", () => {
    assert.ok(matches("third_party.js", ".", "third_party.js"));
    assert.ok(matches("third_party", ".", "third_party/a.js"));
    assert.ok(!matches("third_party", ".", "third_party_ours/a.js"));
});

test("comments, blank lines and dots are not patterns", () => {
    assert.deepEqual(copiedPatterns("# theirs\n\n a.b \n"), ["^a\\.b(?:/|$)"]);
});
