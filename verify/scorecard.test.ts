import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

// The rules that api.scorecard.dev applies before it accepts the results of a workflow, from the README of
// ossf/scorecard-action v2.6.0, "Workflow Restrictions". A broken rule is found here, not by a rejected week.
const APPROVED = ["actions/checkout", "actions/upload-artifact", "github/codeql-action/upload-sarif", "ossf/scorecard-action", "step-security/harden-runner"];

const text = readFileSync(new URL("../.github/workflows/scorecard.yml", import.meta.url), "utf8");
const workflow = parse(text);

test("the workflow publishes its results to scorecard.dev and to code scanning", () => {
    const steps: { uses?: string; with?: Record<string, unknown> }[] = workflow.jobs.analysis.steps;
    const scorecard = steps.find((step) => step.uses?.startsWith("ossf/scorecard-action@"));
    assert.ok(scorecard, "a step runs ossf/scorecard-action");
    assert.equal(scorecard.with?.publish_results, true);
    assert.ok(steps.some((step) => step.uses?.startsWith("github/codeql-action/upload-sarif@")));
});

test("the workflow keeps the rules that let scorecard.dev accept its results", () => {
    assert.equal(workflow.env, undefined, "no env at the top");
    assert.equal(workflow.defaults, undefined, "no defaults at the top");
    assert.deepEqual(workflow.permissions, {}, "no permission at the top");
    for (const [name, job] of Object.entries<Record<string, unknown>>(workflow.jobs)) {
        const writesIdentity = (job.permissions as Record<string, string> | undefined)?.["id-token"] === "write";
        assert.ok(!writesIdentity || name === "analysis", `only the job of Scorecard asks for an identity, not ${name}`);
    }
    const job = workflow.jobs.analysis;
    assert.equal(job.env, undefined);
    assert.equal(job.defaults, undefined);
    assert.equal(job.container, undefined);
    assert.equal(job.services, undefined);
    assert.match(job["runs-on"], /^ubuntu-/);
    for (const step of job.steps as { uses?: string }[]) {
        assert.ok(step.uses, "no run step in the job of Scorecard");
        assert.ok(APPROVED.includes(step.uses.split("@")[0]!), `${step.uses} is not an approved action`);
    }
});

test("it runs on main and every week, and never in a private repository, whose name would become public", () => {
    assert.deepEqual(workflow.on.push.branches, ["main"]);
    assert.ok(workflow.on.schedule.length > 0);
    assert.match(workflow.jobs.analysis.if, /!github\.event\.repository\.private/);
});
