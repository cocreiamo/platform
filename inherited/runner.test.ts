import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { ofGitHub, ofTheOrganization, ownRunners, variable } from "./runner.ts";

const platform = join(import.meta.dirname, "..");
const folder = join(platform, ".github/workflows");

interface Step { uses?: string }
interface Job { uses?: string; "runs-on"?: unknown; steps?: Step[] }

/** Every job of every workflow of the platform, with the file it is in. */
const jobs = readdirSync(folder).sort().flatMap((file) =>
    Object.entries((parse(readFileSync(join(folder, file), "utf8"), { merge: true }) as { jobs: Record<string, Job> }).jobs).map(([name, job]) => ({ file, name, job })),
);
const withSteps = jobs.filter(({ job }) => job.uses === undefined);

/**
 * What our runner must never hold: a credential of a broker beyond the build cache, which the action `cache` asks
 * for, or a stored secret. Read from the job as it is written, so a new job is judged with no line to add here.
 */
const holdsMoreThanTheCache = (job: Job) => (job.steps ?? []).some((step) => /^(cf-contrib\/cloudflare-sts|octo-sts\/action)@/.test(step.uses ?? "")) || JSON.stringify(job).includes("secrets.");

/** scorecard.dev accepts a result only from a runner of GitHub, and every repository holds a copy of this file. */
const alwaysAtGitHub = ["scorecard.yml"];

test("the one line gives a private repository our runner, and anybody else a runner of GitHub", () => {
    assert.equal(ofTheOrganization, "${{ github.event.repository.private && vars.RUNNER_OF_PRIVATE_REPOSITORIES || 'ubuntu-24.04' }}");
    // `a && b || c`: public, or no variable, and the answer is c. The variable is read after `private`, never alone.
    assert.ok(ofTheOrganization.indexOf("github.event.repository.private &&") < ofTheOrganization.indexOf(`vars.${variable}`));
    assert.ok(ofTheOrganization.endsWith(`|| '${ofGitHub}' }}`));
});

test("every job of every workflow says where it runs with one of the two lines: no job is forgotten", () => {
    assert.ok(jobs.length >= 30, `only ${jobs.length} jobs were read`);
    for (const { file, name, job } of jobs) {
        if (job.uses !== undefined) assert.equal(job["runs-on"], undefined, `${file}, ${name}: a job that calls a workflow runs where that workflow says`);
        else assert.ok(job["runs-on"] === ofGitHub || job["runs-on"] === ofTheOrganization, `${file}, ${name}: runs-on is ${JSON.stringify(job["runs-on"])}`);
    }
});

test("a job that holds more than the build cache stays at GitHub; every other job takes the one line", () => {
    const atGitHub = withSteps.filter(({ file, job }) => holdsMoreThanTheCache(job) || alwaysAtGitHub.includes(file));
    const ours = withSteps.filter((each) => !atGitHub.includes(each));
    for (const { file, name, job } of atGitHub) assert.equal(job["runs-on"], ofGitHub, `${file}, ${name}: it holds a credential or a secret, or is of Scorecard, and must stay at GitHub`);
    for (const { file, name, job } of ours) assert.equal(job["runs-on"], ofTheOrganization, `${file}, ${name}: it holds nothing that our runner may not see, and takes the line of the platform`);
    // The reading is not empty on either side, and it finds the jobs we know.
    const named = (list: typeof withSteps) => list.map(({ file, name }) => `${file}: ${name}`);
    for (const known of ["lifecycle.yml: read", "verify.yml: verify", "release.yml: release"]) assert.ok(named(ours).includes(known), known);
    for (const known of ["provide.yml: provide", "publish.yml: site", "publish.yml: wordpress-theme", "back-up.yml: back-up", "back-up.yml: test", "restore.yml: restore", "promote.yml: promote", "update-dependencies.yml: update", "scorecard.yml: analysis"]) assert.ok(named(atGitHub).includes(known), known);
});

test("the job that runs the code of a project asks the broker for the build cache alone", () => {
    const { job } = jobs.find(({ file, name }) => file === "verify.yml" && name === "verify")!;
    assert.ok(job.steps!.some((step) => step.uses === "$/cache"));
    assert.ok(!holdsMoreThanTheCache(job));
    // The action of the cache asks for `project:cache-read` or `project:cache-write`, and for nothing else.
    const cache = readFileSync(join(platform, "cache/action.yml"), "utf8");
    assert.deepEqual([...cache.matchAll(/scopes: (\S+)/g)].map(([, scope]) => scope!.replace(/\$\{\{.*$/, "")), ["project:cache-"]);
});

/** The losses of a repository whose workflows are these. */
function losses(workflows: Record<string, string>): string[] {
    const repository = mkdtempSync(join(tmpdir(), "runner-"));
    mkdirSync(join(repository, ".github/workflows"), { recursive: true });
    for (const [name, text] of Object.entries(workflows)) writeFileSync(join(repository, ".github/workflows", name), text);
    try {
        return ownRunners(repository);
    } finally {
        rmSync(repository, { recursive: true });
    }
}
const workflow = (runsOn: string) => `name: own\non: [push]\njobs:\n  work:\n    runs-on: ${runsOn}\n    steps: [{ run: "true" }]\n`;

test("the platform itself chooses no runner outside the two lines", () => {
    assert.deepEqual(ownRunners(platform), []);
});

test("a workflow of a repository may say a runner of GitHub, or the line of the platform", () => {
    assert.deepEqual(losses({ "own.yml": workflow(ofGitHub), "other.yaml": workflow(ofTheOrganization), "quoted.yml": workflow(`"${ofTheOrganization}" # ours when private`) }), []);
    assert.deepEqual(losses({ "own.yml": `jobs: { work: { runs-on: ${ofGitHub}, steps: [{ run: "true" }] } }\n` }), []);
    assert.deepEqual(losses({ "own.yml": `# runs-on: self-hosted\n${workflow(ofGitHub)}` }), [], "a comment chooses nothing");
    assert.deepEqual(losses({}), []);
});

test("a workflow that names another runner fails, with the file, the line and what to write", () => {
    const [loss, ...others] = losses({ "own.yml": workflow("self-hosted") });
    assert.deepEqual(others, []);
    assert.equal(loss, `.github/workflows/own.yml:5: \`runs-on: self-hosted\` chooses a runner of its own: write \`runs-on: ubuntu-24.04\`, or the line of the platform, which gives a private repository the runner of the organization: \`runs-on: ${ofTheOrganization}\``);
});

test("no other way of naming a runner passes", () => {
    const refused = [
        "[self-hosted, linux]",
        "ubuntu-latest",
        "ubuntu-24.04-arm",
        "${{ vars.RUNNER_OF_PRIVATE_REPOSITORIES }}",
        "${{ vars.RUNNER_OF_PRIVATE_REPOSITORIES || 'ubuntu-24.04' }}",
        "${{ matrix.os }}",
        "{ group: ours }",
        // The value is on the lines below: nothing here can say what it is.
        "\n      - self-hosted",
        "\n      group: ours",
    ];
    for (const runsOn of refused) assert.equal(losses({ "own.yml": workflow(runsOn) }).length, 1, runsOn);
    assert.equal(losses({ "own.yml": `jobs: { work: { runs-on: self-hosted, steps: [] }, other: { "runs-on": ours } }\n` }).length, 1, "one line, one loss");
    assert.equal(losses({ "a.yml": workflow("ours"), "b.yml": workflow("ours") }).length, 2);
});
