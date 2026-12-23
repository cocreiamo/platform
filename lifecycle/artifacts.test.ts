import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const WORKFLOWS = ".github/workflows";

/** The names that the steps of one action give or ask, in every workflow. */
function namesOf(action: string): string[] {
    return readdirSync(WORKFLOWS).flatMap((file) => {
        const steps = readFileSync(`${WORKFLOWS}/${file}`, "utf8").split(/\n\s+- /);
        return steps.filter((step) => step.includes(`uses: actions/${action}@`)).map((step) => /\n\s+name: (\S+)/.exec(step)?.[1] ?? `${file}: no name`);
    });
}

test("a job downloads only an artifact that a workflow uploads under that name", () => {
    const uploaded = new Set(namesOf("upload-artifact"));
    const downloaded = namesOf("download-artifact");
    assert.ok(downloaded.length > 0, "no workflow downloads an artifact");
    for (const name of downloaded) assert.ok(uploaded.has(name), `no workflow uploads the artifact '${name}'`);
});
