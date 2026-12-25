// What GitHub and the merge queue do with a required check, as we saw them do it (2026-12-24, the first repository
// that followed 5.0.0): a check that is never reported keeps a pull request out of the queue for ever; a check that
// is reported as skipped counts as passed. So the job that the rules of a repository ask for, `lifecycle / verify /
// Verify`, must be reported on every pull request: its caller always runs, and the job skips itself. When GitHub or
// the queue is seen to behave another way, correct these words and this test together.
//
// The same holds on main. There the merge queue has verified the tree already, so the job has nothing to do, or only
// a build: it is skipped by a word that Read gives, `nothing`, and never by not calling verify.yml.
//
// A job that is skipped by its `if:` starts no machine: GitHub decides it before it asks for a runner. A machine of
// ours costs more than Read does (measured on 2026-12-25: 194 of 295 jobs of the runner were Read, 36 seconds each for
// 13 of work), so on the pull request of an author Read itself is skipped, unless a plan may be wanted there. An `if:`
// cannot see which files changed, so it reads two things that the event carries: the label `plan`, which a person
// puts, and the branch of the update that moves the release of the platform, which Renovate names. What this file
// cannot prove is said beside each test: no test here starts a job.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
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
/** On the pull request of an author, what asks for Read: the label of a person, or the branch of a release of the platform. */
const A_PLAN_MAY_BE_WANTED = "contains(github.event.pull_request.labels.*.name, 'plan') || (startsWith(github.head_ref, 'renovate/') && endsWith(github.head_ref, 'platform'))";

interface Asked { event: string; headRef?: string; labels?: string[] }
/**
 * What GitHub answers to the `if:` of a job for an event, with no machine. The expression is read as it is written in
 * the workflow: its three functions and its operators mean the same in JavaScript for the texts compared here, but
 * for one thing, that GitHub compares texts without their case, which no case below rests on.
 */
function starts(condition: string, { event, headRef = "", labels = [] }: Asked): boolean {
    const github = { event_name: event, head_ref: event === "pull_request" ? headRef : "" };
    const expression = condition.replaceAll("github.event.pull_request.labels.*.name", "labels").replaceAll("==", "===").replaceAll("!=", "!==");
    assert.doesNotMatch(expression, /github\.event\.|\bneeds\.|\binputs\.|\balways\(/, `the test cannot answer for: ${condition}`);
    const functions = {
        startsWith: (text: string, start: string) => text.startsWith(start),
        endsWith: (text: string, end: string) => text.endsWith(end),
        contains: (list: string[], item: string) => list.includes(item),
    };
    return Boolean(new Function("github", "labels", ...Object.keys(functions), `return (${expression});`)(github, labels, ...Object.values(functions)));
}
const conditionOf = (file: string, name: string): string => {
    const condition = (parse(workflow(file)) as { jobs: Record<string, { if?: string }> }).jobs[name]!.if;
    assert.equal(typeof condition, "string", `${file}, job ${name}, has no \`if:\``);
    return condition!;
};

// Read decides which job gets a credential, and it is the first job of every run. On the pull request of an author it
// has one thing to say: whether the change touches what is provided, so that the plan is made there.
test("Read holds nothing of the project but resources.yaml, and waits for no job", () => {
    const read = job(workflow("lifecycle.yml"), "read");
    assert.ok(!/\n    needs:/.test(read));
    assert.ok(read.includes("    permissions:\n      contents: read\n    outputs:"), "Read holds no credential: it reads, and nothing more");
    const checkouts = read.split("- uses: actions/checkout@").slice(1);
    assert.equal(checkouts.length, 2);
    assert.ok(checkouts[0]!.includes("repository: ${{ job.workflow_repository }}"), "the first checkout is the platform");
    assert.ok(checkouts[1]!.includes("sparse-checkout: resources.yaml\n") && checkouts[1]!.includes("sparse-checkout-cone-mode: false\n") && checkouts[1]!.includes("path: request\n"), "of the project, resources.yaml alone is written to the disk");
    assert.ok(read.includes("HEAD_REF: ${{ github.head_ref }}"), "Read is told whose pull request it is");
});

test("on the pull request of an author Read starts no machine, unless the label `plan` or the branch of a release of the platform asks for it", () => {
    const condition = conditionOf("lifecycle.yml", "read");
    assert.equal(condition, `${NOT_OF_AN_AUTHOR} || ${A_PLAN_MAY_BE_WANTED}`);
    const read = (asked: Asked) => starts(condition, asked);
    // The usual pull request: of a person or of an update, with no label.
    for (const headRef of ["feat/a-shop", "fix/trunk-merge/typo", "renovate/node-26.x", "renovate/major-typescript", "platform", "feat/renovate/platform"]) {
        assert.equal(read({ event: "pull_request", headRef }), false, headRef);
        assert.equal(read({ event: "pull_request", headRef, labels: ["bug", "planned", "Plan "] }), false, `${headRef}, with other labels`);
    }
    // A person asks for the plan with the label, on any branch.
    assert.equal(read({ event: "pull_request", headRef: "feat/a-shop", labels: ["plan"] }), true);
    assert.equal(read({ event: "pull_request", headRef: "feat/a-shop", labels: ["bug", "plan"] }), true);
    // The update of the platform changes what may be provided, and nobody labels it: Renovate names its branch after
    // the group of the update, and puts `major-` before it for a breaking release.
    for (const headRef of ["renovate/platform", "renovate/major-platform"]) assert.equal(read({ event: "pull_request", headRef }), true, headRef);
    // The pull request of the queue, and every event that is not a pull request, as before.
    assert.equal(read({ event: "pull_request", headRef: "trunk-merge/pr-1/0a1b" }), true);
    for (const event of ["push", "schedule", "workflow_dispatch"]) assert.equal(read({ event }), true, event);
});

// Not proven here: that Renovate names the branch so. It was seen to (2026-12-25, `renovate/platform` and
// `renovate/major-platform` in this repository); when it does not, no plan is shown there, and the queue makes its own all the same.
test("the branch that Read knows is the one of the group that the rules of the updates give to a release of the platform", () => {
    const rules = JSON.parse(readFileSync(new URL("../inherited/dependency-updates.json", import.meta.url), "utf8")) as Record<string, unknown> & { packageRules: Record<string, unknown>[] };
    const ofThePlatform = rules.packageRules.filter((rule) => (rule.matchPackageNames as string[] | undefined)?.includes("cocreiamo/platform"));
    assert.deepEqual([...new Set(ofThePlatform.map((rule) => rule.groupName).filter(Boolean))], ["platform"]);
    // Nothing moves the branch away from `renovate/<group>`: no other prefix, name or topic, in any rule.
    for (const rule of [rules, ...rules.packageRules]) for (const key of ["branchPrefix", "additionalBranchPrefix", "branchName", "branchTopic", "groupSlug", "separateMajorMinor"]) assert.equal(key in rule, false, key);
});

test("with Read skipped no job starts a machine, and the two checks that the rules can ask for are reported as skipped", () => {
    const text = workflow("lifecycle.yml");
    const ofAnAuthor: Asked = { event: "pull_request", headRef: "feat/a-shop" };
    assert.equal(starts(conditionOf("lifecycle.yml", "read"), ofAnAuthor), false);
    // The two workflows are called all the same, and a call starts no machine: each skips its own jobs.
    assert.ok(job(text, "verify").includes("    if: always() && (needs.read.result == 'skipped' || needs.read.outputs.verify != '')\n"));
    assert.ok(job(text, "provide").includes("    if: always() && (needs.read.result == 'success' || needs.read.result == 'skipped')\n"));
    // Verify and the jobs beside it know whose pull request it is from the event, not from Read.
    assert.equal(starts(NOT_OF_AN_AUTHOR, ofAnAuthor), false);
    for (const name of ["verify", "languages"]) assert.ok(conditionOf("verify.yml", name).includes(`(${NOT_OF_AN_AUTHOR})`), name);
    assert.ok(conditionOf("verify.yml", "dependencies").includes("github.event_name == 'pull_request' && startsWith(github.head_ref, 'trunk-merge/')"));
    assert.ok(conditionOf("verify.yml", "codeql").includes("needs.languages.result == 'success'"), "CodeQL waits for a job that was skipped");
    // Provide: a skipped Read gives no word, which is `false` for provide.yml, and neither of its jobs starts.
    assert.ok(job(text, "provide").includes("      provide: ${{ needs.read.outputs.provide == 'true' }}\n"));
    assert.ok(job(text, "provide").includes("      move-state-old: ${{ needs.read.outputs.move-state-old }}\n"));
    assert.equal(conditionOf("provide.yml", "provide"), "inputs.provide && inputs.move-state-old == ''");
    assert.equal(conditionOf("provide.yml", "move-state"), "inputs.move-state-old != ''");
    // Every other job waits for Read without `always()`, so GitHub skips it with Read.
    for (const name of ["release", "publish", "publish-tag-manager", "back-up", "restore"]) assert.ok(!job(text, name).includes("always()"), name);
});

// Not proven here: what Atmos does on main. reviewed-plan.test.ts holds the words it was seen to write, and
// provide/test-kept-plan.ts asks the real Atmos.
test("a change of what is provided that got no plan is refused on main: the apply needs the plan that the queue made", () => {
    const atmos = parse(readFileSync(new URL("../provide/atmos.yaml", import.meta.url), "utf8")) as { components: { terraform: { planfiles: Record<string, unknown>; apply_auto_approve: boolean } } };
    assert.equal(atmos.components.terraform.planfiles.required, true, "with no plan kept for what was merged, the deploy fails");
    assert.equal(atmos.components.terraform.planfiles.verify, "fail", "with a plan that no longer fits, the deploy fails");
    assert.equal(atmos.components.terraform.apply_auto_approve, false);
    // Main still asks for the apply, whatever happened on the pull request: Read always runs there.
    const quiet = { ref: "refs/heads/main", actor: "trunk-io[bot]", headRef: "", do: "", day: "", old: "", new: "" };
    for (const changed of ["resources.yaml", ".github/workflows/lifecycle.yml"]) assert.equal(jobsFor({ ...quiet, name: "push", changed: [changed] }, "version: 1\ndomain: { name: a.example, records: {} }\n").provide, "true", changed);
    assert.equal(starts(conditionOf("lifecycle.yml", "read"), { event: "push" }), true);
});

test("every other job of lifecycle.yml waits for Read, and is told what to do by it alone", () => {
    const text = workflow("lifecycle.yml");
    const names = [...text.slice(text.indexOf("\njobs:\n")).matchAll(/\n  ([a-z-]+):\n/g)].map((found) => found[1]!).filter((name) => name !== "read");
    assert.deepEqual(names, ["verify", "release", "provide", "publish", "publish-tag-manager", "back-up", "restore"]);
    for (const name of names) assert.match(job(text, name), /\n    needs: (read|\[read, verify\])\n/, name);
});

test("provide.yml is called whenever Read ended well or was skipped, so that its check is reported on every pull request", () => {
    const provide = job(workflow("lifecycle.yml"), "provide");
    assert.ok(provide.includes("    if: always() && (needs.read.result == 'success' || needs.read.result == 'skipped')\n"), provide);
    assert.ok(!provide.includes("failure") && !provide.includes("cancelled"), "a Read that failed calls nothing: the check stays missing, and the change out of main");
    assert.ok(provide.includes("      provide: ${{ needs.read.outputs.provide == 'true' }}\n"));
    const inner = job(workflow("provide.yml"), "provide");
    assert.ok(inner.includes("    name: Provide\n"), "the rules of a repository can ask for `lifecycle / provide / Provide`");
    assert.ok(inner.includes("    if: inputs.provide && inputs.move-state-old == ''\n"), "with nothing to provide the job skips itself, and is reported");
    assert.ok(!/\n    needs:/.test(inner), "a job that waits for a skipped job is not reported the same way");
    // The pull request of the queue plans when the declaration changed, and so does the one of an author where Read starts.
    const quiet = { ref: "refs/pull/1/merge", actor: "a-person", do: "", day: "", old: "", new: "", changed: ["resources.yaml"] };
    const declared = "version: 1\ndomain: { name: a.example, records: {} }\n";
    for (const headRef of ["trunk-merge/pr-1/0a1b", "feat/a-shop"]) {
        assert.equal(jobsFor({ ...quiet, name: "pull_request", headRef }, declared).provide, "true", headRef);
        assert.equal(jobsFor({ ...quiet, name: "pull_request", headRef, changed: ["README.md"] }, declared).provide, "", headRef);
    }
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
