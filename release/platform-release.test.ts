// What platform-release.yml must keep, read from the file: no test here starts a job. That the job with the
// credential runs no code but the platform's, and asks for the credential last, is held by
// lifecycle/credentials.test.ts, which reads every job.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { ENVIRONMENT } from "./asked.ts";
import { IDENTITY } from "./version-tag.ts";

interface Step { id?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown>; "continue-on-error"?: boolean }
interface Job { if?: string; needs?: string[]; environment?: unknown; permissions?: Record<string, string>; steps?: Step[]; uses?: string }

const root = join(import.meta.dirname, "..");
const text = readFileSync(join(root, ".github/workflows/platform-release.yml"), "utf8");
const workflow = parse(text) as { on: { push: { tags: string[] }; workflow_dispatch: { inputs: Record<string, { required: boolean; type: string }> } }; permissions: unknown; jobs: Record<string, Job> };
const { ask, tag, release } = workflow.jobs as { ask: Job; tag: Job; release: Job };

test("a release is asked with a version and its notes, and nothing else", () => {
    assert.deepEqual(Object.keys(workflow.on.workflow_dispatch.inputs), ["version", "notes"]);
    for (const input of Object.values(workflow.on.workflow_dispatch.inputs)) assert.deepEqual([input.required, input.type], [true, "string"]);
    assert.deepEqual(workflow.permissions, {});
    assert.deepEqual(Object.keys(workflow.jobs), ["ask", "tag", "release"]);
});

test("the tag waits for the refusals and for the approval: its job needs ask and is in the environment that ask reads", () => {
    assert.equal(ask.if, "github.event_name == 'workflow_dispatch'");
    assert.equal(ask.steps!.at(-1)!.run, "mise run release:ask");
    assert.deepEqual(tag.needs, ["ask"]);
    assert.equal(tag.if, undefined, "nothing lets the job start when ask did not pass");
    assert.equal(tag.environment, ENVIRONMENT);
    assert.equal(tag.steps!.at(-1)!.run, "mise run release:tag");
});

test("the job of the tag has no token that writes: what it may do is what the broker gives the identity", () => {
    assert.deepEqual(tag.permissions, { "id-token": "write" });
    assert.deepEqual(ask.permissions, { contents: "read" });
    const broker = tag.steps!.find((step) => step.uses?.startsWith("octo-sts/action@"));
    assert.equal(broker?.with?.identity, IDENTITY);
    // The broker refuses until the identity is declared: the command must then run, to say so in one line.
    assert.equal(broker?.["continue-on-error"], true);
    assert.equal(tag.steps!.at(-1)!.env!.GH_TOKEN, `\${{ steps.${broker?.id}.outputs.token }}`);
});

test("the tag is made on the commit that the run started at, which ask compared with main and main-green", () => {
    assert.equal(tag.steps!.at(-1)!.env!.COMMIT, "${{ github.sha }}");
});

test("what a person typed reaches a command as a value, never as a part of a command", () => {
    for (const [name, job] of Object.entries({ ask, tag })) {
        for (const step of job.steps!) {
            assert.doesNotMatch(step.run ?? "", /\$\{\{/, `${name}: ${step.run}`);
            assert.doesNotMatch(JSON.stringify(step.with ?? {}), /inputs\./, `${name}: an input is given to an action`);
        }
        assert.deepEqual([job.steps!.at(-1)!.env!.VERSION, job.steps!.at(-1)!.env!.NOTES], ["${{ inputs.version }}", "${{ inputs.notes }}"], name);
    }
});

test("the release itself is made one way, from the tag, whoever pushed it: signed and attested by release.yml", () => {
    assert.deepEqual(workflow.on.push.tags, ["v*"]);
    assert.equal(release.if, "github.event_name == 'push'");
    assert.equal(release.uses, "$/.github/workflows/release.yml");
    assert.deepEqual(release.permissions, { contents: "write", "id-token": "write", attestations: "write" });
    // No job that a person starts by hand can write a release: only the push of a tag reaches the one that can.
    for (const job of [ask, tag]) assert.ok(!Object.entries(job.permissions ?? {}).some(([permission, access]) => access === "write" && permission !== "id-token"));
});

test("the list of the workflows of this repository says what the workflow does now", () => {
    assert.match(readFileSync(join(root, ".github/own-workflows"), "utf8"), /^platform-release\.yml: .*asked.*approved/m);
});
