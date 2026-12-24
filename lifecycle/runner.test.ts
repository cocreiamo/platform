// Where a job runs. A job of a private repository runs on the runner of its organization, when the organization has
// one and the job holds nothing that the code of a project may not hold. Every other job runs on a runner of GitHub.
//
// The one line is THE_LINE below. `runs-on` cannot call a function, and a job cannot take it from the job before:
// Verify must need no other job (reported-checks.test.ts), and verify.yml, release.yml and publish-status.yml are
// called without lifecycle.yml too. So the line is written in each job, and this test holds every copy equal.
//
// No repository chooses, and no caller passes anything. The line reads two things that GitHub knows: whether the
// repository is private, and the variable RUNNER_OF_PRIVATE_REPOSITORIES, which the organization sets to the one
// label of its runner. A public repository gets a runner of GitHub whatever the variable says. An organization that
// never set the variable gets a runner of GitHub too: an empty variable is false.
//
// Which side a job is on is read from the job, with the words of credentials.test.ts: no list of jobs is kept here.
// The runner of an organization is a machine that the organization keeps itself. It is trusted as much as the code
// of a project: it gets the build cache, which that code may hold already, and no other credential.
//
// What it does not prove: that a job really runs there. No test here starts a job. runner-canary.yml does, in a
// private repository. It does not prove what the brokers answer to a job on that runner either: its identity says
// `runner_environment: self-hosted`, and the rules of the brokers are not in this repository.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { IMAGE } from "../job-image/job-image.ts";
import { brokerSteps, CACHE_SCOPE, jobs, mentionsStored, readsIdentity, type Job, type Step } from "./workflow-jobs.ts";

const root = join(import.meta.dirname, "..");

/** The variable of the organization that names its runner, by the one label that the runner has. */
const VARIABLE = "RUNNER_OF_PRIVATE_REPOSITORIES";
/** A runner that GitHub makes for one job. */
const OF_GITHUB = "ubuntu-24.04";
/** The runner of the organization for a private repository, when the variable names one; a runner of GitHub otherwise. */
const THE_LINE = `\${{ github.event.repository.private && vars.${VARIABLE} || '${OF_GITHUB}' }}`;

/**
 * Why the job must stay on a runner of GitHub, in words; nothing when it holds at most the build cache. The identity
 * of a job counts only by what asks with it: the step of cache/action.yml asks for the cache of the repository alone.
 */
function mustStayAtGitHub(job: Job, steps: Step[]): string[] {
    const asked = steps.flatMap(brokerSteps);
    const more = asked.map((step) => String(step.with?.scopes ?? step.with?.identity ?? "")).filter((scope) => !CACHE_SCOPE.test(scope));
    const writes = Object.entries(job.permissions ?? {}).filter(([permission, access]) => access === "write" && permission !== "id-token").map(([permission]) => `${permission}: write`);
    const identity = job.permissions?.["id-token"] === "write";
    return [
        ...writes.map((permission) => `the token of the job has \`${permission}\``),
        ...more.map((scope) => `it asks a broker for \`${scope}\``),
        ...(mentionsStored(job) ? ["it reads a stored secret or the token of the job"] : []),
        ...(steps.some(readsIdentity) ? ["a step asks GitHub for the identity token itself"] : []),
        ...(identity && asked.length === 0 ? ["it has an identity (`id-token: write`) that no step of the build cache uses"] : []),
    ];
}

const all = jobs().map((each) => ({ ...each, stays: mustStayAtGitHub(each.job, each.steps) }));
const moved = all.filter(({ stays }) => stays.length === 0);
const kept = all.filter(({ stays }) => stays.length > 0);

test("the line gives the runner of the organization to a private repository alone, and a runner of GitHub when no variable names one", () => {
    assert.equal(THE_LINE, "${{ github.event.repository.private && vars.RUNNER_OF_PRIVATE_REPOSITORIES || 'ubuntu-24.04' }}");
    // `a && b || c`: a public repository, or an empty variable, and the answer is c. The variable is never read alone.
    assert.match(THE_LINE, /^\$\{\{ github\.event\.repository\.private && vars\.\w+ \|\| '[\w.-]+' \}\}$/);
});

test("both sides have jobs, and the ones we know are on their side: reading nothing would pass every test below", () => {
    const names = (of: typeof all) => of.map(({ where }) => where);
    for (const known of ["lifecycle.yml, job read", "verify.yml, job verify", "publish-status.yml, job build"]) assert.ok(names(moved).includes(`.github/workflows/${known}`), `${known} holds at most the build cache`);
    for (const known of ["provide.yml, job provide", "publish.yml, job site", "publish.yml, job wordpress-theme", "back-up.yml, job back-up", "release.yml, job release", "tell-claims.yml, job claims", "scorecard.yml, job analysis"]) assert.ok(names(kept).includes(`.github/workflows/${known}`), `${known} holds more than the build cache`);
});

for (const { where, job, stays } of all) {
    if (stays.length > 0) {
        test(`${where} stays on a runner of GitHub: ${stays.join("; ")}`, () => {
            assert.equal(job["runs-on"], OF_GITHUB, `${where}: \`runs-on\` is ${JSON.stringify(job["runs-on"])}. The job holds more than the build cache (${stays.join("; ")}), and the runner of an organization gets no such job. Write \`runs-on: ${OF_GITHUB}\``);
        });
        continue;
    }
    test(`${where} holds at most the build cache, and takes the line: the runner of the organization in a private repository`, () => {
        assert.equal(job["runs-on"], THE_LINE, `${where}: \`runs-on\` is ${JSON.stringify(job["runs-on"])}. The job holds at most the build cache, so in a private repository it runs on the runner of the organization. Write \`runs-on: ${THE_LINE}\``);
        // The machine of a job there has no Docker, until its image brings it for the image of a job. The one
        // container a job may run in is that image, by its digest: job-image/job-image.test.ts says which jobs do.
        if (job.container !== undefined) assert.deepEqual(job.container, { image: `${IMAGE}@\${{ inputs.digest }}` }, `${where}: \`container:\` names another image than the image of a job by its digest. Bring the program as a tool of mise.toml`);
        assert.equal(job.services, undefined, `${where}: \`services:\` needs Docker, which the runner of an organization does not have. Start the service in a step`);
        for (const step of job.steps ?? []) assert.ok(!step.uses?.startsWith("docker://"), `${where}: \`uses: ${step.uses}\` needs Docker, which the runner of an organization does not have`);
    });
}

test("the two places that tell an organization how to turn it on name the variable that the line reads", () => {
    for (const file of ["README.md", "runner-node/README.md"]) assert.ok(readFileSync(join(root, file), "utf8").includes(`\`${VARIABLE}\``), `${file} does not name ${VARIABLE}`);
});
