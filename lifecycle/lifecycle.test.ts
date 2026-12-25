import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { jobsFor, type Event } from "./lifecycle.ts";

const DOMAIN = "version: 1\ndomain: { name: a.example, records: {} }\n";
const SITE = `${DOMAIN}publish:\n  site: { built-files: _site, worker: a-www }\n`;
const WORDPRESS = `${DOMAIN}verify: { also-allow-licenses: [GPL-2.0-or-later] }\npublish:\n  wordpress-theme: { built-files: _theme }\nhosting: { address: "ssh://u@h:22/www", host-key: ssh-ed25519 AAAA }\nback-up: { wordpress: {} }\ntag-manager: {}\n`;
/** Who GitHub names for a merge of the queue, and for a person. */
const [QUEUE, PERSON] = ["trunk-io[bot]", "a-person"];
/** A push to main by the merge queue, unless the event says otherwise. */
const on = (event: Partial<Event>): Event => ({ name: "push", ref: "refs/heads/main", actor: QUEUE, headRef: "", do: "", day: "", old: "", new: "", changed: [], ...event });
/** The pull request that the merge queue opens to test a change, and the one that a person opened. */
const ofTheQueue = (event: Partial<Event> = {}) => on({ name: "pull_request", ref: "refs/pull/2/merge", headRef: "trunk-merge/pr-1/0a1b", ...event });
const ofAnAuthor = (event: Partial<Event> = {}) => on({ name: "pull_request", ref: "refs/pull/1/merge", headRef: "feat/a-shop", actor: PERSON, ...event });
const NOTHING = { verify: "", "built-files": "{}", "also-allow-licenses": "", release: "", provide: "", "publish-site": "", "publish-site-address": "", "publish-wordpress-theme": "", "publish-tag-manager": "", "back-up": "", restore: "", "move-state-old": "", "move-state-new": "", "hosting-address": "", "hosting-host-key": "" };

test("a repository that declares nothing is verified by the queue, not again on main, and released at a tag", () => {
    assert.deepEqual(jobsFor(ofTheQueue(), ""), { ...NOTHING, verify: "all" });
    assert.deepEqual(jobsFor(ofAnAuthor(), ""), { ...NOTHING, verify: "nothing" });
    assert.deepEqual(jobsFor(on({}), ""), { ...NOTHING, verify: "nothing" });
    assert.deepEqual(jobsFor(on({ ref: "refs/tags/v1.2.3" }), ""), { ...NOTHING, release: "true" });
    assert.deepEqual(jobsFor(on({ name: "schedule" }), ""), NOTHING);
});

// The plan that main applies is the one of the queue: it is made of main with the change, the tree that reaches main.
// Seen on 2026-12-25, when the queue planned nothing: a change with no plan of its author reached main, and no plan
// was there to apply. provide/queue.test.ts follows such a change to main.
test("the pull request of the queue verifies, plans when the change touches what is provided, and publishes nothing", () => {
    const verified = { ...NOTHING, verify: "all", "built-files": '{"site":"_site"}' };
    for (const changed of [["resources.yaml"], [".github/workflows/lifecycle.yml", "README.md"]]) assert.deepEqual(jobsFor(ofTheQueue({ changed }), SITE), { ...verified, provide: "true" }, changed[0]);
    assert.deepEqual(jobsFor(ofTheQueue({ changed: ["src/index.html"] }), SITE), verified, "no plan when the declaration is as it was");
    assert.equal(jobsFor(ofTheQueue({ changed: ["resources.yaml"] }), "").provide, "", "no plan where nothing is declared");
    assert.equal(jobsFor(ofTheQueue(), WORDPRESS)["also-allow-licenses"], "GPL-2.0-or-later");
});

// A plan is also for a reader, and the pull request of the queue is opened after the person asked for the merge: so
// the pull request of an author shows one too, where lifecycle.yml starts Read.
test("the pull request of an author shows the plan when the change touches what is provided, and verifies nothing", () => {
    assert.deepEqual(jobsFor(ofAnAuthor({ changed: ["resources.yaml"] }), SITE), { ...NOTHING, verify: "nothing", provide: "true" });
    assert.equal(jobsFor(ofAnAuthor({ changed: [".github/workflows/lifecycle.yml", "README.md"] }), SITE).provide, "true", "another release of the platform can plan another way");
    assert.equal(jobsFor(ofAnAuthor({ changed: ["src/index.html"] }), SITE).provide, "", "no plan when the declaration is as it was");
    assert.equal(jobsFor(ofAnAuthor({ changed: ["resources.yaml"] }), "").provide, "", "no plan where nothing is declared");
    // Whoever opened it: an update of the dependencies moves the release of the platform, and its plan is shown too.
    assert.equal(jobsFor(ofAnAuthor({ changed: [".github/workflows/lifecycle.yml"], actor: "a-bot[bot]", headRef: "renovate/platform" }), SITE).provide, "true");
    // A branch is the queue's by where it starts, not by a word inside it.
    assert.equal(jobsFor(ofAnAuthor({ changed: ["resources.yaml"], headRef: "fix/trunk-merge/typo" }), SITE).provide, "true");
});

test("main builds, provides and publishes what the file declares", () => {
    assert.deepEqual(jobsFor(on({ changed: ["resources.yaml"] }), SITE), { ...NOTHING, verify: "build", "built-files": '{"site":"_site"}', provide: "true", "publish-site": "a-www", "publish-site-address": "https://a.example" });
    assert.deepEqual(jobsFor(on({ changed: ["src/index.html"] }), SITE), { ...NOTHING, verify: "build", "built-files": '{"site":"_site"}', "publish-site": "a-www", "publish-site-address": "https://a.example" });
    const wordpress = jobsFor(on({}), WORDPRESS);
    assert.equal(wordpress["publish-wordpress-theme"], "true");
    assert.equal(wordpress["built-files"], '{"wordpress-theme":"_theme"}');
    assert.equal(wordpress["also-allow-licenses"], "", "the licences are for Dependency review, which reads a pull request");
    assert.equal(wordpress["hosting-address"], "ssh://u@h:22/www");
    assert.equal(wordpress["hosting-host-key"], "ssh-ed25519 AAAA");
    assert.equal(wordpress["back-up"], "", "a backup is not for every push");
});

// The merge queue verifies main plus the change, and then merges that very tree. Seen on 2026-12-24: the commit that
// the queue tested and the merge on main had the same tree and the same two parents.
test("main does not verify again what the merge queue verified: it builds only what a later job publishes", () => {
    assert.equal(jobsFor(on({}), "").verify, "nothing", "nothing is published: nothing runs, and the check is reported");
    assert.equal(jobsFor(on({}), DOMAIN).verify, "nothing", "a domain is provided, not built");
    assert.equal(jobsFor(on({}), `${DOMAIN}tag-manager: {}\n`).verify, "nothing", "the tag manager is built by the job that publishes it");
    assert.equal(jobsFor(on({}), SITE).verify, "build");
    assert.equal(jobsFor(on({}), WORDPRESS).verify, "build");
});

// The one thing this rests on: nothing reaches main but through the queue. Where that did not hold, main verifies.
test("what reached main without the merge queue is verified there, whole", () => {
    for (const resources of ["", SITE, WORDPRESS]) assert.equal(jobsFor(on({ actor: PERSON }), resources).verify, "all", resources);
    assert.equal(jobsFor(on({ actor: "" }), SITE).verify, "all", "nobody named is not the queue");
    assert.equal(jobsFor(on({ actor: PERSON }), WORDPRESS)["built-files"], '{"wordpress-theme":"_theme"}');
    // A branch that is not main is no business of the queue.
    assert.equal(jobsFor(on({ ref: "refs/heads/other" }), SITE).verify, "all");
});

test("whatever is published from built files, the job that builds them runs first", () => {
    const events = [on({}), on({ actor: PERSON }), on({ changed: ["resources.yaml"] }), on({ name: "workflow_dispatch", do: "publish" }), on({ name: "workflow_dispatch", do: "publish", actor: PERSON })];
    for (const resources of [SITE, WORDPRESS]) for (const event of events) {
        const jobs = jobsFor(event, resources);
        assert.ok(jobs["publish-site"] !== "" || jobs["publish-wordpress-theme"] !== "", "this test is about what is published");
        assert.ok(["build", "all"].includes(jobs.verify), `${event.name} by ${event.actor}: ${jobs.verify}`);
        assert.notEqual(jobs["built-files"], "{}");
    }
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
    assert.deepEqual([ask("publish").verify, ask("publish")["publish-wordpress-theme"], ask("publish").provide], ["build", "true", ""]);
    assert.throws(() => jobsFor(on({ name: "workflow_dispatch", do: "publish" }), DOMAIN), /declares nothing to publish/);
    assert.throws(() => jobsFor(on({ name: "workflow_dispatch", do: "publish" }), ""), /declares nothing to publish/);
    assert.equal(jobsFor(on({ name: "workflow_dispatch", do: "publish" }), `${DOMAIN}tag-manager: {}\n`).verify, "nothing");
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
    assert.deepEqual([jobs.verify, jobs["publish-site"], jobs["publish-site-address"]], ["all", "", ""]);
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
