import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { jobsFor, type Event } from "./lifecycle.ts";

const DOMAIN = "version: 1\ndomain: { name: a.example, records: {} }\n";
const SITE = `${DOMAIN}publish:\n  site: { built-files: _site, worker: a-www }\n`;
const WORDPRESS = `${DOMAIN}verify: { also-allow-licenses: [GPL-2.0-or-later] }\npublish:\n  wordpress-theme: { built-files: _theme }\nhosting: { address: "ssh://u@h:22/www", host-key: ssh-ed25519 AAAA }\nback-up: { wordpress: {} }\ntag-manager: {}\n`;
const on = (event: Partial<Event>): Event => ({ name: "push", ref: "refs/heads/main", do: "", day: "", old: "", new: "", changed: [], ...event });
const NOTHING = { verify: "", "built-files": "{}", "also-allow-licenses": "", release: "", provide: "", "publish-site": "", "publish-site-address": "", "publish-wordpress-theme": "", "publish-tag-manager": "", "back-up": "", restore: "", "move-state-old": "", "move-state-new": "", "hosting-address": "", "hosting-host-key": "" };

test("a repository that declares nothing is verified, and released at a tag", () => {
    assert.deepEqual(jobsFor(on({ name: "pull_request", ref: "refs/pull/1/merge" }), ""), { ...NOTHING, verify: "true" });
    assert.deepEqual(jobsFor(on({}), ""), { ...NOTHING, verify: "true" });
    assert.deepEqual(jobsFor(on({ ref: "refs/tags/v1.2.3" }), ""), { ...NOTHING, release: "true" });
    assert.deepEqual(jobsFor(on({ name: "schedule" }), ""), NOTHING);
});

test("a pull request verifies and shows the plan, and publishes nothing", () => {
    const pullRequest = (changed: string[]) => jobsFor(on({ name: "pull_request", ref: "refs/pull/1/merge", changed }), SITE);
    assert.deepEqual(pullRequest(["resources.yaml"]), { ...NOTHING, verify: "true", "built-files": '{"site":"_site"}', provide: "true" });
    assert.equal(pullRequest(["src/index.html"]).provide, "", "no plan when the declaration is as it was");
});

test("main verifies, provides and publishes what the file declares", () => {
    assert.deepEqual(jobsFor(on({ changed: ["resources.yaml"] }), SITE), { ...NOTHING, verify: "true", "built-files": '{"site":"_site"}', provide: "true", "publish-site": "a-www", "publish-site-address": "https://a.example" });
    assert.deepEqual(jobsFor(on({ changed: ["src/index.html"] }), SITE), { ...NOTHING, verify: "true", "built-files": '{"site":"_site"}', "publish-site": "a-www", "publish-site-address": "https://a.example" });
    const wordpress = jobsFor(on({}), WORDPRESS);
    assert.equal(wordpress["publish-wordpress-theme"], "true");
    assert.equal(wordpress["built-files"], '{"wordpress-theme":"_theme"}');
    assert.equal(wordpress["also-allow-licenses"], "GPL-2.0-or-later");
    assert.equal(wordpress["hosting-address"], "ssh://u@h:22/www");
    assert.equal(wordpress["hosting-host-key"], "ssh-ed25519 AAAA");
    assert.equal(wordpress["back-up"], "", "a backup is not for every push");
});

test("the tag manager is published when what decides it changed, or when a person asks", () => {
    assert.equal(jobsFor(on({ changed: ["style.css"] }), WORDPRESS)["publish-tag-manager"], "");
    assert.equal(jobsFor(on({ changed: ["resources.yaml"] }), WORDPRESS)["publish-tag-manager"], "a.example");
    assert.equal(jobsFor(on({ changed: [".github/workflows/lifecycle.yml"] }), WORDPRESS)["publish-tag-manager"], "a.example");
    assert.equal(jobsFor(on({ name: "workflow_dispatch", do: "publish" }), WORDPRESS)["publish-tag-manager"], "a.example");
    assert.equal(jobsFor(on({ changed: ["resources.yaml"] }), SITE)["publish-tag-manager"], "");
});

test("the night looks for drift and backs up what asks for it", () => {
    assert.deepEqual(jobsFor(on({ name: "schedule" }), SITE), { ...NOTHING, provide: "true" });
    const wordpress = jobsFor(on({ name: "schedule" }), WORDPRESS);
    assert.equal(wordpress["back-up"], "true");
    assert.equal(wordpress.verify, "");
    assert.equal(wordpress["hosting-address"], "ssh://u@h:22/www");
});

test("a person asks for one thing", () => {
    const ask = (what: string, day = "") => jobsFor(on({ name: "workflow_dispatch", do: what, day }), WORDPRESS);
    assert.deepEqual([ask("publish").verify, ask("publish")["publish-wordpress-theme"], ask("publish").provide], ["true", "true", ""]);
    assert.deepEqual([ask("provide").provide, ask("provide").verify], ["true", ""]);
    assert.deepEqual([ask("back-up")["back-up"], ask("back-up").restore], ["true", ""]);
    assert.deepEqual([ask("restore").restore, ask("restore", "2026-12-31").restore, ask("restore")["back-up"]], ["latest", "2026-12-31", ""]);
    assert.throws(() => ask("restore", "yesterday; rm -rf"), /day/);
    assert.throws(() => ask("anything"), /publish, provide, move-state, back-up or restore/);
    assert.throws(() => jobsFor(on({ name: "workflow_dispatch", do: "back-up" }), SITE), /declares no backup/);
});

test("a person moves the state of a renamed component, and nothing else runs", () => {
    const move = (old: string, renamed: string, ref = "refs/heads/main") => jobsFor(on({ name: "workflow_dispatch", do: "move-state", old, new: renamed, ref }), WORDPRESS);
    assert.deepEqual(move("telemetry", "vitals"), { ...NOTHING, "move-state-old": "telemetry", "move-state-new": "vitals" });
    // Also for a repository that no longer declares what the state was made for.
    assert.equal(jobsFor(on({ name: "workflow_dispatch", do: "move-state", old: "telemetry", new: "vitals" }), "")["move-state-new"], "vitals");
    assert.throws(() => move("telemetry", ""), /move-state needs old and new/);
    assert.throws(() => move("", "vitals"), /move-state needs old and new/);
    assert.throws(() => move("telemetry", "telemetry"), /has that name already/);
    assert.throws(() => move("../7/telemetry", "vitals"), /not the name of a component/);
    assert.throws(() => move("telemetry", "vitals.tfstate"), /not the name of a component/);
    assert.throws(() => move("telemetry", "vitals", "refs/heads/other"), /Only main/);
    // The names are read only when a person asks to move.
    assert.deepEqual(jobsFor(on({ name: "workflow_dispatch", do: "provide", old: "telemetry", new: "vitals" }), SITE), { ...NOTHING, provide: "true" });
});

test("nothing is published or changed outside main", () => {
    const jobs = jobsFor(on({ name: "workflow_dispatch", do: "publish", ref: "refs/heads/other" }), SITE);
    assert.deepEqual([jobs.verify, jobs["publish-site"], jobs["publish-site-address"]], ["true", "", ""]);
    assert.throws(() => jobsFor(on({ name: "workflow_dispatch", do: "restore", ref: "refs/heads/other" }), WORDPRESS), /main/);
});

test("a file that is wrong stops everything, and says where", () => {
    assert.throws(() => jobsFor(on({}), "version: 1\ndomain: { name: a.example, records: {} }\npublish: { ftp: {} }"), /publish/);
    assert.throws(() => jobsFor(on({}), `${DOMAIN}publish:\n  wordpress-theme: { built-files: _theme }\n`), /hosting/);
    assert.throws(() => jobsFor(on({}), `${DOMAIN}back-up: { wordpress: {} }\n`), /hosting/);
    assert.throws(() => jobsFor(on({}), `${DOMAIN}publish:\n  site: { built-files: ../secrets, worker: a }\n`), /built-files/);
});

test("lifecycle.yml hands every answer to the jobs that follow", () => {
    const workflow = readFileSync(new URL("../.github/workflows/lifecycle.yml", import.meta.url), "utf8");
    for (const name of Object.keys(NOTHING)) assert.ok(workflow.includes(`      ${name}: \${{ steps.read.outputs.${name} }}\n`), `the job read has no output ${name}`);
    assert.ok(workflow.includes("      site-address: ${{ needs.read.outputs.publish-site-address }}\n"), "publish.yml is not told the address of the site");
});
