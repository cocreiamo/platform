// What GitHub and the merge queue do with a required check, as we saw them do it (2026-12-24, the first repository
// that followed 5.0.0): a check that is never reported keeps a pull request out of the queue for ever; a check that
// is reported as skipped counts as passed. So the job that the rules of a repository ask for, `lifecycle / verify /
// Verify`, must be reported on every pull request: its caller always runs, and the job skips itself. When GitHub or
// the queue is seen to behave another way, correct these words and this test together.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const workflow = (name: string) => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");
/** The lines of one job of a workflow: from its name to the next job. */
function job(text: string, name: string): string {
    const jobs = text.slice(text.indexOf("\njobs:\n"));
    const start = jobs.indexOf(`\n  ${name}:\n`);
    assert.notEqual(start, -1, `no job ${name}`);
    const rest = jobs.slice(start + 1);
    const next = rest.slice(1).search(/\n  [a-z-]+:\n/);
    return next === -1 ? rest : rest.slice(0, next + 1);
}
const NOT_OF_AN_AUTHOR = "github.event_name != 'pull_request' || startsWith(github.head_ref, 'trunk-merge/')";

test("the pull request of an author starts no work: the first job of lifecycle.yml is skipped there", () => {
    assert.ok(job(workflow("lifecycle.yml"), "read").includes(`if: ${NOT_OF_AN_AUTHOR}`));
});

test("verify.yml is called also when the first job was skipped, so that its checks are reported", () => {
    const verify = job(workflow("lifecycle.yml"), "verify");
    assert.ok(verify.includes("if: always() && (needs.read.result == 'skipped' || needs.read.outputs.verify == 'true')"), verify);
    assert.ok(verify.includes("built-files: ${{ needs.read.outputs.built-files || '{}' }}"), "an input that the skipped job did not give has a value");
});

test("the required job is named Verify, has no need of another job, and skips itself on the pull request of an author", () => {
    const verify = job(workflow("verify.yml"), "verify");
    assert.ok(verify.includes("    name: Verify\n"), "the rules of the organization ask for `lifecycle / verify / Verify`");
    assert.ok(verify.includes(`    if: ${NOT_OF_AN_AUTHOR}\n`));
    assert.ok(!/\n    needs:/.test(verify), "a job that waits for a skipped job is not reported the same way");
});

test("no other job of verify.yml runs on the pull request of an author", () => {
    const text = workflow("verify.yml");
    assert.ok(job(text, "languages").includes(`(${NOT_OF_AN_AUTHOR})`));
    assert.ok(job(text, "codeql").includes("needs.languages.result == 'success'"));
    assert.ok(job(text, "dependencies").includes("startsWith(github.head_ref, 'trunk-merge/')"));
});
