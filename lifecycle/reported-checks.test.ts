// What GitHub and the merge queue do with a required check, as we saw them do it (2026-12-24, the first repository
// that followed 5.0.0): a check that is never reported keeps a pull request out of the queue for ever; a check that
// is reported as skipped counts as passed. So the job that the rules of a repository ask for, `lifecycle / verify /
// Verify`, must be reported on every pull request: its caller always runs, and the job skips itself. When GitHub or
// the queue is seen to behave another way, correct these words and this test together.
//
// The same holds on main. There the merge queue has verified the tree already, so the job has nothing to do, or only
// a build: it is skipped by a word that Read gives, `nothing`, and never by not calling verify.yml.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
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

// Read decides which job gets a credential. It is the one job that runs on the pull request of an author every time,
// so that a plan is made there when the change touches what is provided, and only then.
test("on the pull request of an author one job always runs, Read, and it holds nothing of the project but resources.yaml", () => {
    const read = job(workflow("lifecycle.yml"), "read");
    assert.ok(read.includes("    if: github.event_name != 'pull_request' || !startsWith(github.head_ref, 'trunk-merge/')\n"), "Read runs for every event but the pull request of the queue");
    // It installs nothing of the platform either: its command is one file.
    assert.deepEqual([...read.matchAll(/\n +(?:- )?run: (.*)/g)].map((found) => found[1]), ["mise run lifecycle:read"]);
    assert.ok(!/\n    needs:/.test(read));
    assert.ok(read.includes("    permissions:\n      contents: read\n    outputs:"), "Read holds no credential: it reads, and nothing more");
    const checkouts = read.split("- uses: actions/checkout@").slice(1);
    assert.equal(checkouts.length, 2);
    assert.ok(checkouts[0]!.includes("repository: ${{ job.workflow_repository }}"), "the first checkout is the platform");
    assert.ok(checkouts[1]!.includes("sparse-checkout: resources.yaml\n") && checkouts[1]!.includes("sparse-checkout-cone-mode: false\n") && checkouts[1]!.includes("path: request\n"), "of the project, resources.yaml alone is written to the disk");
    assert.ok(read.includes("HEAD_REF: ${{ github.head_ref }}"), "Read is told whose pull request it is");
});

test("every other job of lifecycle.yml waits for Read, and is told what to do by it alone", () => {
    const text = workflow("lifecycle.yml");
    const names = [...text.slice(text.indexOf("\njobs:\n")).matchAll(/\n  ([a-z-]+):\n/g)].map((found) => found[1]!).filter((name) => name !== "read");
    assert.deepEqual(names, ["verify", "release", "provide", "publish", "publish-tag-manager", "back-up", "restore"]);
    for (const name of names) assert.match(job(text, name), /\n    needs: (read|\[read, verify\])\n/, name);
});

test("provide.yml is called whenever Read ended well or was skipped, so that its check is reported on every pull request", () => {
    const provide = job(workflow("lifecycle.yml"), "provide");
    assert.ok(provide.includes("    if: always() && (needs.read.result == 'skipped' || needs.read.result == 'success')\n"), provide);
    assert.ok(provide.includes("      provide: ${{ needs.read.outputs.provide == 'true' }}\n"));
    const inner = job(workflow("provide.yml"), "provide");
    assert.ok(inner.includes("    name: Provide\n"), "the rules of a repository can ask for `lifecycle / provide / Provide`");
    assert.ok(inner.includes("    if: inputs.provide && inputs.move-state-old == ''\n"), "with nothing to provide the job skips itself, and is reported");
    assert.ok(!/\n    needs:/.test(inner), "a job that waits for a skipped job is not reported the same way");
    // The pull request of the queue plans nothing, and the one of an author does when the declaration changed.
    const quiet = { ref: "refs/pull/1/merge", actor: "a-person", do: "", day: "", old: "", new: "", changed: ["resources.yaml"] };
    const declared = "version: 1\ndomain: { name: a.example, records: {} }\n";
    assert.equal(jobsFor({ ...quiet, name: "pull_request", headRef: "trunk-merge/pr-1/0a1b" }, declared).provide, "");
    assert.equal(jobsFor({ ...quiet, name: "pull_request", headRef: "feat/a-shop" }, declared).provide, "true");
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
    assert.equal(jobsFor({ ...quiet, name: "push", ref: "refs/heads/main", actor: "trunk-io[bot]", headRef: "" }, "").verify, "nothing");
    for (const actor of ["trunk-io[bot]", "a-person"]) for (const ref of ["refs/heads/main", "refs/heads/other"]) for (const [name, headRef] of [["push", ""], ["pull_request", "feat/a-shop"], ["pull_request", "trunk-merge/pr-1/0a1b"]] as const) {
        assert.notEqual(jobsFor({ ...quiet, name, ref, actor, headRef }, "").verify, "", `${name} to ${ref} by ${actor}`);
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
    // And the plan, which a person reads, never waits for a job that runs code of the project.
    assert.ok(!job(text, "provide").includes("verify"));
});

// On the pull request of the queue nothing gets a credential, so no job is spent on reading: Verify is the one job
// of a private repository there.
test("on the pull request of the queue Read is skipped, and Verify reads resources.yaml itself, as a step", () => {
    const text = workflow("lifecycle.yml");
    // Every job but verify and provide waits for Read without `always()`: with Read skipped, they are skipped.
    for (const name of ["release", "publish", "publish-tag-manager", "back-up", "restore"]) assert.ok(!job(text, name).includes("always()"), name);
    const verify = job(workflow("verify.yml"), "verify");
    assert.ok(verify.includes("      - if: github.event_name == 'pull_request'\n        uses: $/lifecycle\n"), "a resources.yaml that is wrong stops the change in the required job");
    const dependencies = job(workflow("verify.yml"), "dependencies");
    assert.ok(dependencies.includes("      - id: read\n        uses: $/lifecycle\n"));
    assert.ok(dependencies.includes("sparse-checkout: resources.yaml\n") && dependencies.includes("fetch-depth: 2\n"), "of the project it holds resources.yaml alone, with the commit before to see what changed");
    assert.ok(dependencies.includes("steps.read.outputs.also-allow-licenses"));
});

// The property that lets Read be a step there: what decides which job gets a credential never comes from a job that
// ran code of the project.
test("no job that runs code of the project can start another job, or tell one what to do", () => {
    const verify = workflow("verify.yml");
    assert.ok(!/\n {4}outputs:/.test(verify.slice(0, verify.indexOf("\njobs:\n"))), "verify.yml gives nothing to its caller");
    // Languages names the languages for CodeQL, and runs no code of the project: it lists the files that git tracks.
    for (const name of ["verify", "codeql", "dependencies"]) assert.ok(!job(verify, name).includes("    outputs:\n"), `${name} gives something to another job`);
    assert.ok(!job(verify, "languages").includes("mise run"), "Languages runs a command of the project");
    assert.deepEqual([...verify.matchAll(/\n    needs: (.*)/g)].map((found) => found[1]), ["languages"], "CodeQL waits for the list of languages, which runs no code of the project");
    const lifecycle = workflow("lifecycle.yml");
    assert.ok(!lifecycle.includes("needs.verify."), "no job of lifecycle.yml reads what Verify says");
    for (const output of lifecycle.matchAll(/\$\{\{ *needs\.([a-z-]+)\.(outputs|result)/g)) assert.equal(output[1], "read", output[0]);
    // The action that reads inside a job gives the licences, and nothing that names a job.
    assert.deepEqual([...readFileSync(new URL("./action.yml", import.meta.url), "utf8").matchAll(/\n  ([a-z-]+):\n    description: .*\n    value:/g)].map((found) => found[1]), ["also-allow-licenses"]);
});

// `mise run setup` is for a person: beside the packages it writes two git hooks, and no job commits or pushes.
test("no job prepares a clone as a person does: a job installs the packages, and no git hook", () => {
    for (const file of readdirSync(new URL("../.github/workflows/", import.meta.url))) {
        assert.ok(!workflow(file).includes("mise run setup"), `${file} runs \`mise run setup\`: a job runs \`mise run update\``);
    }
});

// The provider is some 200 MB, and each component asks for the same one.
test("the components of one run share the provider that the first downloaded", () => {
    const provide = readFileSync(new URL("../provide/provide.ts", import.meta.url), "utf8");
    assert.match(provide, /TF_PLUGIN_CACHE_DIR: mkdtempSync\(/);
});
