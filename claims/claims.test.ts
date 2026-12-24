import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { type Answers, byTagJob, type Call, callsIn, differences, NAMES, verdict } from "./claims.ts";
import { type Recorded, recorded, RECORDED_ON } from "./recorded.ts";

const root = join(import.meta.dirname, "..");
const read = (name: string) => readFileSync(join(root, ".github/workflows", name), "utf8");
const asking = read("ask-claims.yml");
const telling = read("tell-claims.yml");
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
const NO_RELEASE_HOLDS_IT = { tag: "v8.0.0", holdsIt: false };
const judge = (each: Call[], answers: Answers, newest = NO_RELEASE_HOLDS_IT) => verdict(each, answers, REF, newest, () => OF_THE_TAG);

test("ask-claims.yml calls the tiny workflow by a commit and by a branch, and the job that compares waits for every call", () => {
    assert.deepEqual(calls.map(({ job, by }) => [job, by]).filter(([, by]) => by !== "tag"), [["by-commit", "commit"], ["by-branch", "branch"]]);
    const workflow = parse(asking) as { jobs: Record<string, { needs?: string[]; uses?: string; permissions?: Record<string, string> }> };
    assert.deepEqual([...workflow.jobs.compare!.needs!].sort(), calls.map((call) => call.job).sort());
    // Only a job that asks for the token has an identity.
    for (const [name, job] of Object.entries(workflow.jobs)) assert.deepEqual(job.permissions, job.uses ? { "id-token": "write" } : { contents: "read" }, name);
});

test("the commit that ask-claims.yml names holds tell-claims.yml", (t) => {
    const { at } = calls.find((call) => call.by === "commit")!;
    const git = (...args: string[]) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
    if (git("cat-file", "-e", `${at}^{commit}`).status !== 0 && git("rev-parse", "--is-shallow-repository").stdout.trim() === "true") {
        return t.skip(`this clone is shallow and does not have the commit ${at}: run \`git fetch --unshallow\` to see this test`);
    }
    assert.equal(git("cat-file", "-e", `${at}:.github/workflows/tell-claims.yml`).status, 0, `the commit ${at} that ask-claims.yml names does not hold tell-claims.yml: name a commit of main that does`);
});

test("answers as the recorded ones pass, and say in words that the call by tag was not asked", () => {
    const { wrong, notes } = judge(calls, answered(calls));
    assert.deepEqual(wrong, []);
    if (!calls.some((call) => call.by === "tag")) {
        assert.deepEqual(notes, ["The call by a tag was NOT asked: no release holds tell-claims.yml yet (the newest is v8.0.0). From the first release that holds it, this job fails and gives the job to add."]);
    }
});

test("an answer that differs stops the run, and so does a call that gave none", () => {
    const moved = judge(calls, answered(calls, (call, claims) => (call.by === "branch" ? { ...claims, job_workflow_ref: claims.job_workflow_ref!.replace("@refs/heads/", "@") } : claims)));
    assert.deepEqual(moved.wrong, ["by-branch, called by branch: `job_workflow_ref` is `cocreiamo/platform/.github/workflows/tell-claims.yml@main`, and was `cocreiamo/platform/.github/workflows/tell-claims.yml@refs/heads/main`"]);

    const { "by-commit": _, ...others } = answered(calls);
    assert.deepEqual(judge(calls, others).wrong, ["by-commit, called by commit: no answer, the job compare does not need it: name it in `needs` of that job"]);
    assert.deepEqual(judge(calls, { ...others, "by-commit": { result: "failure", outputs: {} } }).wrong, ["by-commit, called by commit: no answer, it ended with failure: read its log"]);
    assert.deepEqual(judge(calls, { ...others, "by-commit": { result: "success", outputs: {} } }).wrong, ["by-commit, called by commit: no answer, it ended well and gave no claims: read its log"]);
    assert.match(judge(calls, { ...others, "by-commit": { result: "success", outputs: { claims: "not JSON" } } }).wrong.join("\n"), /the answer is not JSON/);
    // A workflow that lost a call says less than it must.
    assert.match(judge(calls.filter((call) => call.by !== "branch"), answered(calls)).wrong.join("\n"), /has no job that calls tell-claims\.yml by a branch/);
});

test("from the first release that holds tell-claims.yml the run fails until the call by tag is written, and gives its lines", () => {
    const withoutTag = calls.filter((call) => call.by !== "tag");
    const { wrong } = judge(withoutTag, answered(withoutTag), { tag: "v8.1.0", holdsIt: true });
    const job = byTagJob("cocreiamo/platform", "v8.1.0");
    assert.deepEqual(wrong, [`The release v8.1.0 holds tell-claims.yml, and ask-claims.yml does not call it by a tag yet. Add this job to .github/workflows/ask-claims.yml, and \`by-tag\` to \`needs\` of the job compare:\n${job}`]);

    // The lines it gives are read back as a call by that tag, and its answer is compared with the commit of the tag.
    const withTag = callsIn(`${asking}\n${job}`);
    assert.deepEqual(withTag.at(-1), { job: "by-tag", repository: "cocreiamo/platform", file: "tell-claims.yml", by: "tag", at: "v8.1.0" });
    assert.deepEqual(judge(withTag, answered(withTag), { tag: "v8.1.0", holdsIt: true }), { wrong: [], notes: [] });
    const branchCommit = judge(withTag, answered(withTag, (call, claims) => (call.by === "tag" ? { ...claims, job_workflow_sha: OF_MAIN } : claims)), { tag: "v8.1.0", holdsIt: true });
    assert.deepEqual(branchCommit.wrong, [`by-tag, called by tag: \`job_workflow_sha\` is \`${OF_MAIN}\`, and was \`${OF_THE_TAG}\``]);
    // An older release that holds the file answers the same: a note, not a failure.
    assert.deepEqual(judge(withTag, answered(withTag), { tag: "v9.0.0", holdsIt: true }), { wrong: [], notes: ["The call by a tag asks v8.1.0, and the newest release is v9.0.0: any release that holds tell-claims.yml gives the same answer."] });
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
