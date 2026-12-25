import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { type Answers, byTagJob, type Call, callsIn, differences, expected, NAMES, THROUGH, TOLD_BY, verdict } from "./claims.ts";
import { EXPECTED_OF_V8_1_0, type Recorded, recorded, RECORDED_ON } from "./recorded.ts";
import { runInTest } from "../lib/run-in-test.ts";

const root = join(import.meta.dirname, "..");
const read = (name: string) => readFileSync(join(root, ".github/workflows", name), "utf8");
const asking = read("ask-claims.yml");
const telling = read("tell-claims.yml");
const relaying = read("relay-claims.yml");
const differencesOf = (each: Recorded, claims: Record<string, unknown> = each.claims) => differences(each.call, claims, each.ref, each.commitOfTag);
const of = (by: Call["by"]) => recorded.find((each) => each.call.by === by)!;

test("what GitHub answered in the recorded runs is what the comparison expects, for each way of calling", () => {
    assert.match(RECORDED_ON, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual([...new Set(recorded.map((each) => each.call.by))].sort(), ["branch", "commit", "tag"]);
    for (const each of recorded) {
        assert.match(each.run, /^https:\/\/github\.com\/cocreiamo\/platform\/actions\/runs\/\d+$/);
        assert.deepEqual(differencesOf(each), [], `${each.run}, ${each.job}`);
    }
});

test("two calls deep, the recorded job of the inner workflow carries the form of the outer call: the tag in full, or the commit", () => {
    const deep = recorded.filter((each) => each.call.through !== undefined);
    assert.deepEqual(deep.map((each) => [each.call.through, each.call.by, each.claims.job_workflow_ref]), [
        ["lifecycle.yml", "tag", "cocreiamo/platform/.github/workflows/verify.yml@refs/tags/v7.1.0"],
        ["lifecycle.yml", "commit", "cocreiamo/platform/.github/workflows/verify.yml@8b18f96e18f07f8745dd95c2a3ef0bed39e1cc9d"],
    ]);
    // The claim names the inner workflow, never the one between.
    for (const each of deep) assert.doesNotMatch(each.claims.job_workflow_ref!, /lifecycle\.yml/);
});

test("a call by tag must name the tag in full and the commit of the tag: a branch, a short name or another commit is a difference", () => {
    const tag = of("tag");
    const changed = (claims: Record<string, string>) => differencesOf(tag, { ...tag.claims, ...claims });
    assert.deepEqual(changed({ job_workflow_ref: "cocreiamo/platform/.github/workflows/verify.yml@v7.1.0" }), [
        "direct, called by tag: `job_workflow_ref` is `cocreiamo/platform/.github/workflows/verify.yml@v7.1.0`, and was `cocreiamo/platform/.github/workflows/verify.yml@refs/tags/v7.1.0`",
    ]);
    assert.equal(changed({ job_workflow_ref: "cocreiamo/platform/.github/workflows/verify.yml@refs/heads/v7.1.0" }).length, 1);
    assert.equal(changed({ job_workflow_ref: `cocreiamo/platform/.github/workflows/verify.yml@${tag.commitOfTag}` }).length, 1);
    // The commit of the run, where the commit of the tag was.
    assert.deepEqual(changed({ job_workflow_sha: tag.claims.sha! }), [`direct, called by tag: \`job_workflow_sha\` is \`${tag.claims.sha}\`, and was \`${tag.commitOfTag}\``]);
});

test("a call by commit names the commit and nothing else, a call by branch names the branch in full", () => {
    const commit = of("commit");
    assert.equal(differencesOf(commit, { ...commit.claims, job_workflow_ref: `cocreiamo/platform/.github/workflows/verify.yml@refs/tags/v7.1.0` }).length, 1);
    assert.equal(differencesOf(commit, { ...commit.claims, job_workflow_sha: commit.claims.sha }).length, 1);
    const branch = of("branch");
    assert.equal(differencesOf(branch, { ...branch.claims, job_workflow_ref: "cocreiamo/platform/.github/workflows/claims.yml@experiment/claims-of-called-workflows" }).length, 1);
    assert.deepEqual(differencesOf(branch, { ...branch.claims, job_workflow_sha: "c19c983" }), ["direct, called by branch: `job_workflow_sha` is `c19c983`, and was a commit of 40 characters"]);
});

test("the ref of the run, the visibility and the runner are compared, and a claim that is gone is a difference", () => {
    const each = of("commit");
    for (const [name, value] of [["ref", "refs/pull/1/merge"], ["repository_visibility", "private"], ["runner_environment", "self-hosted"]] as const) {
        assert.equal(differencesOf(each, { ...each.claims, [name]: value }).length, 1, name);
    }
    const { job_workflow_ref: _, ...without } = each.claims;
    assert.deepEqual(differencesOf(each, without), ["nested, called by commit: `job_workflow_ref` is not in the answer"]);
    // tell-claims.yml gives null for a claim that the token does not have.
    assert.equal(differencesOf(each, { ...each.claims, runner_environment: null }).length, 1);
});

const calls = callsIn(asking);
const REF = "refs/heads/main";
const OF_MAIN = "a".repeat(40);
const OF_THE_TAG = "b".repeat(40);
/** The claims that GitHub would give a call today, were nothing changed since the recorded runs. */
const asRecorded = (call: Call) => ({
    job_workflow_ref: `${call.repository}/.github/workflows/${call.file}@${{ tag: `refs/tags/${call.at}`, commit: call.at, branch: `refs/heads/${call.at}` }[call.by]}`,
    job_workflow_sha: { tag: OF_THE_TAG, commit: call.at, branch: OF_MAIN }[call.by],
    ref: REF,
    repository_visibility: "public",
    runner_environment: "github-hosted",
});
const answered = (each: Call[], change: (call: Call, claims: Record<string, string>) => Record<string, string> = (_, claims) => claims): Answers =>
    Object.fromEntries(each.map((call) => [call.job, { result: "success", outputs: { claims: JSON.stringify(change(call, asRecorded(call))) } }]));
const direct = calls.filter((call) => call.through === undefined);
/** ask-claims.yml as it was before it asked the call two deep by a tag: what the verdict said then is still tested. */
const beforeTwoDeepByTag = calls.filter((call) => call.job !== "nested-by-tag");
/** The tag that ask-claims.yml asks by. Renovate moves it, so no test but the one of v8.1.0 names a version. */
const ASKED = direct.find((call) => call.by === "tag")?.at ?? "no call by tag";
/** As the day the call two deep was written: the newest release holds tell-claims.yml and not relay-claims.yml. */
const NEWEST = { tag: ASKED, holds: [TOLD_BY] };
const NESTED_BY_TAG_NOT_ASKED = (newest: string) => `The call by a tag through relay-claims.yml was NOT asked: no release holds relay-claims.yml yet (the newest is ${newest}). From the first release that holds it, this job fails and gives the job to add.`;
const judge = (each: Call[], answers: Answers, newest = NEWEST) => verdict(each, answers, REF, newest, () => OF_THE_TAG);

test("ask-claims.yml calls the tiny workflow by a commit and by a branch, directly and two calls deep, and the job that compares waits for every call", () => {
    assert.deepEqual(calls.filter(({ by }) => by !== "tag").map(({ job, by, through }) => [job, by, through ?? "directly"]), [
        ["by-commit", "commit", "directly"],
        ["by-branch", "branch", "directly"],
        ["nested-by-commit", "commit", "relay-claims.yml"],
        ["nested-by-branch", "branch", "relay-claims.yml"],
    ]);
    // Whatever is between, the claims are those of a job of tell-claims.yml.
    assert.deepEqual([...new Set(calls.map((call) => call.file))], ["tell-claims.yml"]);
    const workflow = parse(asking) as { jobs: Record<string, { needs?: string[]; uses?: string; permissions?: Record<string, string> }> };
    assert.deepEqual([...workflow.jobs.compare!.needs!].sort(), calls.map((call) => call.job).sort());
    // Only a job that asks for the token has an identity.
    for (const [name, job] of Object.entries(workflow.jobs)) assert.deepEqual(job.permissions, job.uses ? { "id-token": "write" } : { contents: "read" }, name);
});

test("every commit that ask-claims.yml names holds the workflows that the call runs", (t) => {
    const git = (...args: string[]) => runInTest("git", args, { cwd: root });
    const byCommit = calls.filter((call) => call.by === "commit");
    assert.equal(byCommit.length, 2);
    for (const { job, at, through } of byCommit) {
        if (git("cat-file", "-e", `${at}^{commit}`).status !== 0 && git("rev-parse", "--is-shallow-repository").stdout.trim() === "true") {
            return t.skip(`this clone is shallow and does not have the commit ${at}: run \`git fetch --unshallow\` to see this test`);
        }
        // A workflow called as `$/…` is read at the commit of the workflow that calls it.
        for (const file of [TOLD_BY, ...(through ? [through] : [])]) {
            assert.equal(git("cat-file", "-e", `${at}:.github/workflows/${file}`).status, 0, `${job}: the commit ${at} that ask-claims.yml names does not hold ${file}: name a commit of main that does`);
        }
    }
});

test("the call by tag names a release that holds tell-claims.yml, and must answer with the tag in full and the commit of the tag", (t) => {
    const git = (...args: string[]) => runInTest("git", args, { cwd: root });
    assert.deepEqual(direct.filter((call) => call.by === "tag"), [{ job: "by-tag", repository: "cocreiamo/platform", file: "tell-claims.yml", by: "tag", at: ASKED }]);
    assert.match(ASKED, /^v\d+\.\d+\.\d+$/);
    // The first release that holds the file, whatever tag is asked today.
    const ofV810: Call = { job: "by-tag", repository: "cocreiamo/platform", file: "tell-claims.yml", by: "tag", at: "v8.1.0" };
    assert.deepEqual(expected(ofV810, REF, EXPECTED_OF_V8_1_0.commit), {
        job_workflow_ref: "cocreiamo/platform/.github/workflows/tell-claims.yml@refs/tags/v8.1.0",
        job_workflow_sha: "fee0087936ba0dc69c5eab0be8a3192e787ad964",
        ref: REF,
        repository_visibility: "public",
        runner_environment: "github-hosted",
    });
    assert.deepEqual(differences(ofV810, EXPECTED_OF_V8_1_0.claims, EXPECTED_OF_V8_1_0.claims.ref, EXPECTED_OF_V8_1_0.commit), []);
    const has = (tag: string) => git("rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`);
    if (has("v8.1.0").status !== 0 || has(ASKED).status !== 0) return t.skip(`this clone does not have the tags v8.1.0 and ${ASKED}: run \`git fetch --tags\` to see what they name and hold`);
    assert.equal(has("v8.1.0").stdout.trim(), EXPECTED_OF_V8_1_0.commit);
    assert.equal(git("cat-file", "-e", `refs/tags/${ASKED}:.github/workflows/tell-claims.yml`).status, 0, `the release ${ASKED} that ask-claims.yml names does not hold tell-claims.yml: the run would end at its start`);
    // The first release with tell-claims.yml has no workflow between, so the call two deep names a later one, which holds both.
    assert.notEqual(git("cat-file", "-e", "refs/tags/v8.1.0:.github/workflows/relay-claims.yml").status, 0);
    for (const { at } of calls.filter((call) => call.by === "tag" && call.through)) {
        if (has(at).status !== 0) return t.skip(`this clone does not have the tag ${at}: run \`git fetch --tags\``);
        for (const file of [TOLD_BY, THROUGH]) assert.equal(git("cat-file", "-e", `refs/tags/${at}:.github/workflows/${file}`).status, 0, `the release ${at} that ask-claims.yml names two deep does not hold ${file}`);
    }
});

test("relay-claims.yml only calls tell-claims.yml, the way lifecycle.yml calls its inner workflows, and passes the answer on", () => {
    interface Calling { permissions?: Record<string, string>; uses?: string; steps?: unknown; with?: unknown; secrets?: unknown }
    const workflow = parse(relaying) as { on: Record<string, { outputs: Record<string, { value: string }> }>; permissions: Record<string, string>; jobs: Record<string, Calling> };
    assert.deepEqual(Object.keys(workflow.on), ["workflow_call"]);
    assert.deepEqual(workflow.permissions, {});
    assert.deepEqual(Object.keys(workflow.jobs), ["tell"]);
    const job = workflow.jobs.tell!;
    assert.deepEqual(job, { permissions: { "id-token": "write" }, uses: "$/.github/workflows/tell-claims.yml" });
    assert.equal(workflow.on.workflow_call!.outputs.claims!.value, "${{ jobs.tell.outputs.claims }}");
    // The same form as the call that a project really makes.
    const lifecycle = parse(read("lifecycle.yml")) as { jobs: Record<string, Calling> };
    assert.equal(lifecycle.jobs.verify!.uses, "$/.github/workflows/verify.yml");
    assert.equal(THROUGH, "relay-claims.yml");
});

test("answers as the recorded ones pass, and a call by tag two deep that is not asked is said in words", () => {
    const { wrong, notes } = judge(calls, answered(calls));
    assert.deepEqual(wrong, []);
    if (!calls.some((call) => call.by === "tag" && call.through)) assert.deepEqual(notes, [NESTED_BY_TAG_NOT_ASKED(ASKED)]);
});

test("two calls deep, the answer must name tell-claims.yml at the ref of the outer call: the workflow between, or a short branch, is a difference", () => {
    const nested = calls.filter((call) => call.through === THROUGH && call.by !== "tag");
    assert.deepEqual(answered(nested), {
        "nested-by-commit": { result: "success", outputs: { claims: JSON.stringify({ job_workflow_ref: `cocreiamo/platform/.github/workflows/tell-claims.yml@${nested[0]!.at}`, job_workflow_sha: nested[0]!.at, ref: REF, repository_visibility: "public", runner_environment: "github-hosted" }) } },
        "nested-by-branch": { result: "success", outputs: { claims: JSON.stringify({ job_workflow_ref: "cocreiamo/platform/.github/workflows/tell-claims.yml@refs/heads/main", job_workflow_sha: OF_MAIN, ref: REF, repository_visibility: "public", runner_environment: "github-hosted" }) } },
    });
    const between = judge(calls, answered(calls, (call, claims) => (call.job === "nested-by-commit" ? { ...claims, job_workflow_ref: claims.job_workflow_ref!.replace("tell-claims.yml", "relay-claims.yml") } : claims)));
    assert.deepEqual(between.wrong, [`nested-by-commit, called by commit: \`job_workflow_ref\` is \`cocreiamo/platform/.github/workflows/relay-claims.yml@${nested[0]!.at}\`, and was \`cocreiamo/platform/.github/workflows/tell-claims.yml@${nested[0]!.at}\``]);
    // The commit of the branch, where the commit that was named must be.
    const ofTheRun = judge(calls, answered(calls, (call, claims) => (call.job === "nested-by-commit" ? { ...claims, job_workflow_sha: OF_MAIN } : claims)));
    assert.deepEqual(ofTheRun.wrong, [`nested-by-commit, called by commit: \`job_workflow_sha\` is \`${OF_MAIN}\`, and was \`${nested[0]!.at}\``]);
    const short = judge(calls, answered(calls, (call, claims) => (call.job === "nested-by-branch" ? { ...claims, job_workflow_ref: claims.job_workflow_ref!.replace("@refs/heads/", "@") } : claims)));
    assert.deepEqual(short.wrong, ["nested-by-branch, called by branch: `job_workflow_ref` is `cocreiamo/platform/.github/workflows/tell-claims.yml@main`, and was `cocreiamo/platform/.github/workflows/tell-claims.yml@refs/heads/main`"]);
    // A workflow that lost a call two deep says less than it must, even with the direct calls in place.
    assert.deepEqual(judge(calls.filter((call) => call.job !== "nested-by-commit"), answered(calls)).wrong, ["ask-claims.yml has no job that calls tell-claims.yml through relay-claims.yml by a commit: write it again"]);
    assert.deepEqual(judge(calls.filter((call) => call.job !== "nested-by-branch"), answered(calls)).wrong, ["ask-claims.yml has no job that calls tell-claims.yml through relay-claims.yml by a branch: write it again"]);
});

test("an answer that differs stops the run, and so does a call that gave none", () => {
    const moved = judge(calls, answered(calls, (call, claims) => (call.job === "by-branch" ? { ...claims, job_workflow_ref: claims.job_workflow_ref!.replace("@refs/heads/", "@") } : claims)));
    assert.deepEqual(moved.wrong, ["by-branch, called by branch: `job_workflow_ref` is `cocreiamo/platform/.github/workflows/tell-claims.yml@main`, and was `cocreiamo/platform/.github/workflows/tell-claims.yml@refs/heads/main`"]);

    const { "by-commit": _, ...others } = answered(calls);
    assert.deepEqual(judge(calls, others).wrong, ["by-commit, called by commit: no answer, the job compare does not need it: name it in `needs` of that job"]);
    assert.deepEqual(judge(calls, { ...others, "by-commit": { result: "failure", outputs: {} } }).wrong, ["by-commit, called by commit: no answer, it ended with failure: read its log"]);
    assert.deepEqual(judge(calls, { ...others, "by-commit": { result: "success", outputs: {} } }).wrong, ["by-commit, called by commit: no answer, it ended well and gave no claims: read its log"]);
    assert.match(judge(calls, { ...others, "by-commit": { result: "success", outputs: { claims: "not JSON" } } }).wrong.join("\n"), /the answer is not JSON/);
    // A workflow that lost a call says less than it must.
    assert.match(judge(calls.filter((call) => call.by !== "branch"), answered(calls)).wrong.join("\n"), /has no job that calls tell-claims\.yml by a branch: write it again\n.*has no job that calls tell-claims\.yml through relay-claims\.yml by a branch/);
});

test("until a release holds tell-claims.yml the call by tag is not asked, and from the first that holds it the run fails and gives its lines", () => {
    const withoutTag = calls.filter((call) => call.by !== "tag");
    const before = judge(withoutTag, answered(withoutTag), { tag: "v8.0.0", holds: [] });
    assert.deepEqual(before.wrong, []);
    assert.equal(before.notes[0], "The call by a tag was NOT asked: no release holds tell-claims.yml yet (the newest is v8.0.0). From the first release that holds it, this job fails and gives the job to add.");
    const { wrong } = judge(withoutTag, answered(withoutTag));
    const job = byTagJob("cocreiamo/platform", ASKED);
    assert.deepEqual(wrong, [`The release ${ASKED} holds tell-claims.yml, and ask-claims.yml does not call it by a tag yet. Add this job to .github/workflows/ask-claims.yml, and \`by-tag\` to \`needs\` of the job compare:\n${job}`]);

    // The lines it gives are read back as the call by tag that ask-claims.yml has today.
    assert.deepEqual(callsIn(job), direct.filter((call) => call.by === "tag"));
    const branchCommit = judge(calls, answered(calls, (call, claims) => (call.job === "by-tag" ? { ...claims, job_workflow_sha: OF_MAIN } : claims)));
    assert.deepEqual(branchCommit.wrong, [`by-tag, called by tag: \`job_workflow_sha\` is \`${OF_MAIN}\`, and was \`${OF_THE_TAG}\``]);
    // An older release that holds the file answers the same: a note, not a failure.
    assert.deepEqual(judge(beforeTwoDeepByTag, answered(beforeTwoDeepByTag), { tag: "v98.0.0", holds: [TOLD_BY] }), { wrong: [], notes: [`The call by a tag asks ${ASKED}, and the newest release is v98.0.0: any release that holds tell-claims.yml gives the same answer.`, NESTED_BY_TAG_NOT_ASKED("v98.0.0")] });
});

test("from the first release that holds relay-claims.yml the run fails until the call by tag two deep is written, and gives its lines", () => {
    const V99_0_0 = { tag: "v99.0.0", holds: [TOLD_BY, THROUGH] };
    const job = byTagJob("cocreiamo/platform", "v99.0.0", THROUGH);
    assert.equal(job, "  nested-by-tag:\n    permissions:\n      id-token: write\n    uses: cocreiamo/platform/.github/workflows/relay-claims.yml@v99.0.0\n");
    assert.deepEqual(judge(beforeTwoDeepByTag, answered(beforeTwoDeepByTag), V99_0_0), {
        wrong: [`The release v99.0.0 holds relay-claims.yml, and ask-claims.yml does not call it by a tag yet. Add this job to .github/workflows/ask-claims.yml, and \`nested-by-tag\` to \`needs\` of the job compare:\n${job}`],
        notes: [`The call by a tag asks ${ASKED}, and the newest release is v99.0.0: any release that holds tell-claims.yml gives the same answer.`],
    });

    // The lines it gives are read back as a call two deep by that tag: the answer names tell-claims.yml at the tag.
    const withTag = [...beforeTwoDeepByTag, ...callsIn(job)];
    assert.deepEqual(withTag.at(-1), { job: "nested-by-tag", repository: "cocreiamo/platform", file: "tell-claims.yml", through: "relay-claims.yml", by: "tag", at: "v99.0.0" });
    assert.equal(JSON.parse(answered(withTag)["nested-by-tag"]!.outputs!.claims!).job_workflow_ref, "cocreiamo/platform/.github/workflows/tell-claims.yml@refs/tags/v99.0.0");
    assert.deepEqual(judge(withTag, answered(withTag), V99_0_0).wrong, []);
    const between = judge(withTag, answered(withTag, (call, claims) => (call.job === "nested-by-tag" ? { ...claims, job_workflow_ref: "cocreiamo/platform/.github/workflows/relay-claims.yml@refs/tags/v99.0.0" } : claims)), V99_0_0);
    assert.deepEqual(between.wrong, ["nested-by-tag, called by tag: `job_workflow_ref` is `cocreiamo/platform/.github/workflows/relay-claims.yml@refs/tags/v99.0.0`, and was `cocreiamo/platform/.github/workflows/tell-claims.yml@refs/tags/v99.0.0`"]);
});

test("tell-claims.yml gives the claims that are compared and never the token", () => {
    const workflow = parse(telling) as { on: { workflow_call: { outputs: Record<string, { value: string }> } }; jobs: Record<string, { permissions: Record<string, string>; outputs: Record<string, string>; steps: { id?: string; uses?: string; run?: string; with?: { script?: string } }[] }> };
    assert.deepEqual(Object.keys(workflow.jobs), ["claims"]);
    const job = workflow.jobs.claims!;
    assert.deepEqual(job.permissions, { "id-token": "write" });
    assert.equal(job.steps.length, 1, "one step asks for the token and reads it: no other step can see it");
    const script = job.steps[0]!.with!.script!;
    assert.deepEqual(JSON.parse(/const NAMES = (\[.*\]);/.exec(script)![1]!), [...NAMES]);
    // The token is named where it is asked for and where it is decoded, and nowhere else.
    assert.deepEqual(script.split("\n").filter((line) => /\btoken\b/.test(line) && !line.trim().startsWith("//")).map((line) => line.trim()), [
        'const token = await core.getIDToken("nobody");',
        'const all = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));',
    ]);
    assert.deepEqual(script.split("\n").filter((line) => /core\.(info|setOutput|debug|notice|warning|error|exportVariable|saveState|summary)/.test(line)).map((line) => line.trim()), [
        "core.info(JSON.stringify(claims, null, 2));",
        'core.setOutput("claims", JSON.stringify(claims));',
    ]);
    assert.equal(job.outputs.claims, "${{ steps.tell.outputs.claims }}");
    assert.equal(workflow.on.workflow_call.outputs.claims!.value, "${{ jobs.claims.outputs.claims }}");
});
