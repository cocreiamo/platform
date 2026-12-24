// What GitHub and the merge queue do with a required check, as we saw them do it (2026-12-24, the first repository
// that followed 5.0.0): a check that is never reported keeps a pull request out of the queue for ever; a check that
// is reported as skipped counts as passed. So the job that the rules of a repository ask for, `lifecycle / verify /
// Verify`, must be reported on every pull request: its caller always runs, and the job skips itself. When GitHub or
// the queue is seen to behave another way, correct these words and this test together.
//
// The same holds on main. There the merge queue has verified the tree already, so the job has nothing to do, or only
// a build: it is skipped by a word that Read gives, `nothing`, and never by not calling verify.yml.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { jobsFor } from "./lifecycle.ts";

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
    assert.ok(verify.includes("if: always() && (needs.read.result == 'skipped' || needs.read.outputs.verify != '')"), verify);
    assert.ok(verify.includes("run: ${{ needs.read.outputs.verify || 'all' }}"), "where Read was skipped, verify.yml decides by itself");
    assert.ok(verify.includes("built-files: ${{ needs.read.outputs.built-files || '{}' }}"), "an input that the skipped job did not give has a value");
});

test("the required job is named Verify, has no need of another job, and skips itself on the pull request of an author", () => {
    const verify = job(workflow("verify.yml"), "verify");
    assert.ok(verify.includes("    name: Verify\n"), "the rules of the organization ask for `lifecycle / verify / Verify`");
    assert.ok(verify.includes(`    if: inputs.run != 'nothing' && (${NOT_OF_AN_AUTHOR})\n`));
    assert.ok(!/\n    needs:/.test(verify), "a job that waits for a skipped job is not reported the same way");
});

test("no other job of verify.yml runs on the pull request of an author", () => {
    const text = workflow("verify.yml");
    assert.ok(job(text, "languages").includes(`(${NOT_OF_AN_AUTHOR})`));
    assert.ok(job(text, "codeql").includes("needs.languages.result == 'success'"));
    assert.ok(job(text, "dependencies").includes("startsWith(github.head_ref, 'trunk-merge/')"));
});

test("on main, when nothing is left to verify, verify.yml is still called and its job skips itself: the check is reported", () => {
    // The word is never empty for a push or a pull request: an empty one would not call verify.yml at all.
    const quiet = { do: "", day: "", old: "", new: "", changed: [] };
    assert.equal(jobsFor({ ...quiet, name: "push", ref: "refs/heads/main", actor: "trunk-io[bot]" }, "").verify, "nothing");
    for (const actor of ["trunk-io[bot]", "a-person"]) for (const ref of ["refs/heads/main", "refs/heads/other"]) for (const name of ["push", "pull_request"]) {
        assert.notEqual(jobsFor({ ...quiet, name, ref, actor }, "").verify, "", `${name} to ${ref} by ${actor}`);
    }
    const text = workflow("verify.yml");
    assert.match(text, /\n      run:\n(?:.*\n)*?        default: all\n/, "called without the word, as platform-ci.yml does, it verifies everything");
    // Skipping is the business of the job Verify alone: the jobs beside it do not read the word.
    for (const name of ["languages", "codeql", "dependencies"]) assert.ok(!job(text, name).includes("inputs.run"), name);
});

test("the job Verify runs all of ci, or update and build alone, and nothing else", () => {
    const verify = job(workflow("verify.yml"), "verify");
    assert.ok(verify.includes("      - if: inputs.run != 'build'\n        run: mise run ci\n"));
    assert.ok(verify.includes("      - if: inputs.run == 'build'\n        run: mise run ci build\n"));
    assert.equal(verify.match(/mise run /g)?.length, 2);
});

test("only what reads the built files waits for the build", () => {
    const text = workflow("lifecycle.yml");
    assert.ok(job(text, "publish").includes("    needs: [read, verify]\n"));
    // A job that waits for a skipped job is skipped too: on main, with nothing to build, Verify is skipped.
    for (const name of ["release", "provide", "publish-tag-manager", "back-up", "restore"]) assert.ok(job(text, name).includes("    needs: read\n"), name);
});
