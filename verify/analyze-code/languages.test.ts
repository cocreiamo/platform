import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import { codeqlLanguages, ignoredPaths } from "./languages.ts";

test("each language that CodeQL reads is found by the files that git tracks", () => {
    const files = [".github/workflows/ci.yml", "src/app.ts", "web/index.mjs", "tools/run.py", "cmd/main.go", "README.md"];
    assert.deepEqual(codeqlLanguages(files, []), [
        { language: "actions", "build-mode": "none" },
        { language: "go", "build-mode": "autobuild" },
        { language: "javascript-typescript", "build-mode": "none" },
        { language: "python", "build-mode": "none" },
    ]);
});

test("an action of the repository counts as actions code", () => {
    assert.deepEqual(codeqlLanguages(["use-cache/action.yml"], []), [{ language: "actions", "build-mode": "none" }]);
});

test("a project with nothing that CodeQL reads has no language, so the job is skipped", () => {
    assert.deepEqual(codeqlLanguages(["README.md", "LICENSE", "site/index.html"], []), []);
});

test("the code of others that .copied lists brings no language", () => {
    const copied = ["^modules/memory/adapters/cognee(?:/|$)"];
    assert.deepEqual(codeqlLanguages(["modules/memory/adapters/cognee/a.py", "src/app.ts"], copied), [
        { language: "javascript-typescript", "build-mode": "none" },
    ]);
});

test("the .copied patterns become the paths that CodeQL ignores, from the root", () => {
    assert.deepEqual(ignoredPaths("# theirs\nmodules/memory/adapters/cognee/\n/vendor.js\n", "."), ["modules/memory/adapters/cognee/**", "vendor.js"]);
    assert.deepEqual(ignoredPaths("adapters/*/\n", "modules"), ["modules/adapters/*/**"]);
});

test("verify-project.yml runs CodeQL on the languages found, only where code scanning exists", () => {
    const workflow = parse(readFileSync(new URL("../../.github/workflows/verify-project.yml", import.meta.url), "utf8"));
    const codeql = workflow.jobs.codeql;
    assert.ok(codeql, "verify-project.yml has a codeql job");
    assert.match(codeql.if, /github\.event\.repository\.private/);
    assert.equal(codeql.permissions["security-events"], "write");
    const uses: string[] = codeql.steps.map((step: { uses?: string }) => step.uses ?? "");
    assert.ok(uses.some((each) => each.startsWith("github/codeql-action/init@")));
    assert.ok(uses.some((each) => each.startsWith("github/codeql-action/analyze@")));
});
