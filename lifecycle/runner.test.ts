// Where a job runs. Every job of a private repository runs on the runner of its organization, when the organization
// has one: the jobs that hold a credential too. An organization pays GitHub for no minute of a private repository.
// A job of a public repository runs on a runner of GitHub, as before.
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
// One kind of job does not take the line: a job that a private repository never starts, because its `if:` refuses
// one (Scorecard, CodeQL). No list of jobs is kept here: the kind is read from the job.
//
// What it is given. The runner of an organization is a machine that the organization keeps itself, and it is given
// what a job is given: the keys of a hosting, the credentials of the brokers, a token that writes. Whoever controls
// that machine controls those jobs. README.md beside this file says it to whoever turns the runner on.
//
// What it does not prove: that a job really runs there. No test here starts a job. runner-canary.yml does, in a
// private repository. It does not prove what the brokers answer to a job on that runner either: its identity says
// `runner_environment: self-hosted`, and the rules of the brokers are not in this repository. A broker that asks
// for `github-hosted` refuses every such job until its rule accepts the other value for a private repository.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { IMAGE } from "../job-image/job-image.ts";
import { held, jobs } from "./workflow-jobs.ts";

const root = join(import.meta.dirname, "..");

/** The variable of the organization that names its runner, by the one label that the runner has. */
const VARIABLE = "RUNNER_OF_PRIVATE_REPOSITORIES";
/** A runner that GitHub makes for one job. */
const OF_GITHUB = "ubuntu-24.04";
/** The runner of the organization for a private repository, when the variable names one; a runner of GitHub otherwise. */
const THE_LINE = `\${{ github.event.repository.private && vars.${VARIABLE} || '${OF_GITHUB}' }}`;

/**
 * Whether a private repository never starts the job: its `if:` asks, before anything else or together with everything
 * else, that the repository is not private. An `||` could let a private repository in, so it is not read as a refusal.
 */
function refusesPrivate(condition: string | undefined): boolean {
    const text = (condition ?? "").replace(/^\$\{\{|\}\}$/g, "");
    return !text.includes("||") && text.split("&&").some((part) => part.trim() === "!github.event.repository.private");
}

const all = jobs().map((each) => ({ ...each, publicAlone: refusesPrivate(each.job.if) }));

test("the line gives the runner of the organization to a private repository alone, and a runner of GitHub when no variable names one", () => {
    assert.equal(THE_LINE, "${{ github.event.repository.private && vars.RUNNER_OF_PRIVATE_REPOSITORIES || 'ubuntu-24.04' }}");
    // `a && b || c`: a public repository, or an empty variable, and the answer is c. The variable is never read alone.
    assert.match(THE_LINE, /^\$\{\{ github\.event\.repository\.private && vars\.\w+ \|\| '[\w.-]+' \}\}$/);
});

test("a job is of public repositories alone only when its `if:` cannot let a private one in", () => {
    assert.equal(refusesPrivate("${{ !github.event.repository.private && github.ref_name == github.event.repository.default_branch }}"), true);
    assert.equal(refusesPrivate("${{ github.event_name == 'pull_request' && !github.event.repository.private }}"), true);
    assert.equal(refusesPrivate("!github.event.repository.private"), true);
    assert.equal(refusesPrivate(undefined), false);
    assert.equal(refusesPrivate("${{ github.event.repository.private }}"), false);
    assert.equal(refusesPrivate("${{ !github.event.repository.private || inputs.all }}"), false);
    assert.equal(refusesPrivate("${{ !github.event.repository.private && a || b }}"), false);
});

test("the jobs we know are read as what they are: reading nothing would pass every test below", () => {
    const names = (of: typeof all) => of.map(({ where }) => where);
    const everywhere = all.filter(({ publicAlone }) => !publicAlone);
    for (const known of ["lifecycle.yml, job read", "verify.yml, job verify", "provide.yml, job provide", "publish.yml, job site", "publish.yml, job wordpress-theme", "back-up.yml, job back-up", "restore.yml, job restore", "release.yml, job release"]) assert.ok(names(everywhere).includes(`.github/workflows/${known}`), `${known} runs in a private repository too`);
    for (const known of ["scorecard.yml, job analysis", "verify.yml, job codeql"]) assert.ok(names(all.filter(({ publicAlone }) => publicAlone)).includes(`.github/workflows/${known}`), `${known} never runs in a private repository`);
    // The jobs that hold a credential are among them: the rule below is not only for the jobs that hold nothing.
    assert.ok(everywhere.filter(({ job, steps }) => held(job, steps).length > 0).length >= 10);
});

for (const { where, job, steps, publicAlone } of all) {
    if (publicAlone) {
        test(`${where} never runs in a private repository, and may name a runner of GitHub`, () => {
            assert.ok(job["runs-on"] === OF_GITHUB || job["runs-on"] === THE_LINE, `${where}: \`runs-on\` is ${JSON.stringify(job["runs-on"])}. Write \`runs-on: ${OF_GITHUB}\``);
        });
        continue;
    }
    const holds = held(job, steps);
    test(`${where} takes the line: in a private repository it runs on the runner of the organization${holds.length > 0 ? `, with what it holds (${holds.join("; ")})` : ""}`, () => {
        assert.equal(job["runs-on"], THE_LINE, `${where}: \`runs-on\` is ${JSON.stringify(job["runs-on"])}. Every job that a private repository can start runs on the runner of its organization, so that no minute of GitHub is paid for. Write \`runs-on: ${THE_LINE}\`. A job for public repositories alone says so in its \`if:\`, with \`!github.event.repository.private\``);
        // The one container a job may run in is the image of a job, by its digest: job-image/job-image.test.ts says
        // which jobs do.
        if (job.container !== undefined) {
            assert.deepEqual(Object.keys(job.container ?? {}), ["image"], `${where}: \`container:\` says more than its image`);
            assert.match((job.container as { image: string }).image, new RegExp(`^${IMAGE}@(sha256:[0-9a-f]{64}|\\$\\{\\{ inputs\\.digest \\}\\})$`), `${where}: \`container:\` names another image than the image of a job by its digest. Bring the program as a tool of mise.toml`);
        }
        assert.equal(job.services, undefined, `${where}: \`services:\` needs Docker, which the runner of an organization does not have. Start the service in a step`);
        for (const step of job.steps ?? []) assert.ok(!step.uses?.startsWith("docker://"), `${where}: \`uses: ${step.uses}\` needs Docker, which the runner of an organization does not have`);
    });
}

test("the two places that tell an organization how to turn it on name the variable that the line reads", () => {
    for (const file of ["lifecycle/README.md", "runner-node/README.md"]) assert.ok(readFileSync(join(root, file), "utf8").includes(`\`${VARIABLE}\``), `${file} does not name ${VARIABLE}`);
});

test("the page beside this test says what the runner of an organization is given, under the words that a reader looks for", () => {
    const readme = readFileSync(join(root, "lifecycle/README.md"), "utf8");
    assert.match(readme, /^## What the runner of an organization is given$/m);
    assert.match(readme, /runner_environment: self-hosted/);
});
