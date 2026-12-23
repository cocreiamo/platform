import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const read = (file: string) => readFileSync(join(import.meta.dirname, file), "utf8");

test("the types that the error names are the types that the check accepts", () => {
    const accepted = [.../allowed_types = \[(.*)\]/.exec(read("commit-message.toml"))![1]!.matchAll(/"(\w+)"/g)].map(([, type]) => type);
    const named = /Types: ([\w, ]+)/.exec(read("tasks/check-commit-message.ts"))![1]!.split(", ");
    assert.deepEqual(accepted, named);
});
