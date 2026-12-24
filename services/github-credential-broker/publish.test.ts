import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

interface Job { permissions: Record<string, string>; steps: { uses?: string; with?: Record<string, string>; run?: string; env?: Record<string, string> }[] }
const { jobs } = parse(readFileSync(".github/workflows/publish-github-credential-broker.yml", "utf8")) as { jobs: Record<string, Job> };
const settings = readFileSync("services/github-credential-broker/wrangler.jsonc", "utf8");
const publish = readFileSync("services/github-credential-broker/publish.ts", "utf8");

test("one job publishes the broker, with the credential of its own profile and nothing of the caller", () => {
    assert.deepEqual(Object.keys(jobs), ["publish"]);
    const { permissions, steps } = jobs.publish!;
    assert.deepEqual(permissions, { "id-token": "write" });
    const broker = steps.filter((step) => step.uses?.startsWith("cf-contrib/cloudflare-sts@"));
    assert.deepEqual(broker.map((step) => step.with), [{ url: "https://cloudflare-credential-broker.cocreiamo.workers.dev", scopes: "github-credential-broker:publish" }]);
    assert.equal(steps.indexOf(broker[0]!), steps.length - 2, "the credential is asked last, before the one step that uses it");
    assert.equal(steps.at(-1)!.run, "mise run services:github-credential-broker:publish");
    assert.deepEqual(steps.filter((step) => step.uses?.startsWith("actions/checkout@")).map((step) => step.with?.repository), ["${{ job.workflow_repository }}"]);
});

test("the key of the GitHub App stays on the Worker: publishing neither names it nor is given it", () => {
    // A secret put on a Worker outlives a deploy that does not name it; a variable of the same name would take its place.
    const withoutComments = settings.replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(withoutComments, /GITHUB_APP|"secrets"|secrets_store_secrets/);
    assert.doesNotMatch(publish, /"secret"|GITHUB_APP/);
    assert.doesNotMatch(JSON.stringify(jobs), /secrets\.|GITHUB_APP/);
});
