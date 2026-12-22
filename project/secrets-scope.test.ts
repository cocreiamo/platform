import assert from "node:assert/strict";
import { test } from "node:test";
import { logOptions } from "./secrets-scope.ts";

test("CI reads every commit of every branch", () => {
    assert.equal(logOptions(true), "--all");
});

test("a push reads only the commits of HEAD that no remote has", () => {
    assert.equal(logOptions(false), "HEAD --not --remotes");
});
