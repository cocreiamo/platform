import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeGitHub } from "../lib/fake-github.ts";
import { copies, later, newer, pin, proposeNewCopies } from "./copies.ts";

const CONFIG = `def copy(name, url, ref, path):
    core.workflow(name = name)

copy("cognee", "https://github.com/topoteretes/cognee.git", "v1.6.16", "modules/memory/adapters/cognee")
copy("anima", "https://github.com/cocreiamo/anima.git", "${"a".repeat(40)}", "anima")
`;
const [COGNEE, ANIMA] = copies(CONFIG);
const RELEASES = (...tags: [string, boolean?][]) => [200, tags.map(([tag_name, draft = false]) => ({ tag_name, draft }))] as [number, unknown];

test("reads every copy of the config", () => {
    assert.deepEqual(COGNEE, { name: "cognee", url: "https://github.com/topoteretes/cognee.git", ref: "v1.6.16", path: "modules/memory/adapters/cognee" });
    assert.equal(ANIMA!.ref, "a".repeat(40));
});

test("pins one copy and leaves the others", () => {
    const pinned = pin(CONFIG, COGNEE!, "v1.7.0");
    assert.equal(copies(pinned)[0]!.ref, "v1.7.0");
    assert.equal(copies(pinned)[1]!.ref, "a".repeat(40));
});

test("compares versions as numbers", () => {
    assert.ok(later("v1.10.0", "v1.9.2"));
    assert.ok(!later("v1.6.16", "v1.6.16"));
    assert.ok(later("0.9", "v0.8.9"));
});

test("takes the latest plain release, pre-release or not, and no draft or candidate", async () => {
    const { ask } = fakeGitHub({ "GET repos/topoteretes/cognee/releases?per_page=100": RELEASES(["v1.6.17"], ["v2.0.0", true], ["v1.7.0-rc1"], ["v1.6.15"]) });
    assert.equal(await newer(ask, COGNEE!), "v1.6.17");
});

test("finds nothing newer when the pin is the latest", async () => {
    const { ask } = fakeGitHub({ "GET repos/topoteretes/cognee/releases?per_page=100": RELEASES(["v1.6.16"], ["v1.6.15"]) });
    assert.equal(await newer(ask, COGNEE!), undefined);
});

test("moves a copy pinned at a commit to the last commit of the default branch", async () => {
    const { ask } = fakeGitHub({
        "GET repos/cocreiamo/anima": [200, { default_branch: "main" }],
        "GET repos/cocreiamo/anima/commits/main": [200, { sha: "b".repeat(40) }],
    });
    assert.equal(await newer(ask, ANIMA!), "b".repeat(40));
});

test("refuses a pin that is neither a release nor a whole commit", async () => {
    await assert.rejects(newer(fakeGitHub({}).ask, { ...COGNEE!, ref: "main" }), /pin a release/);
});

const REPOSITORY = {
    "GET repos/us/app": [200, { default_branch: "main" }],
    "GET repos/us/app/contents/copy.bara.sky?ref=main": [200, { content: Buffer.from(CONFIG).toString("base64"), sha: "file" }],
    "GET repos/topoteretes/cognee/releases?per_page=100": RELEASES(["v1.6.17"]),
    "GET repos/cocreiamo/anima": [200, { default_branch: "main" }],
    "GET repos/cocreiamo/anima/commits/main": [200, { sha: "a".repeat(40) }],
    "GET repos/us/app/commits/main": [200, { sha: "head" }],
    "PATCH repos/us/app/git/refs/heads/copybara/cognee": [200, {}],
    "PUT repos/us/app/contents/copy.bara.sky": [200, {}],
    "GET repos/us/app/pulls?state=open&head=us:copybara/cognee": [200, []],
    "POST repos/us/app/pulls": [201, { html_url: "the pull request" }],
} satisfies Record<string, [number, unknown]>;

test("pins the new release on the branch, has Copybara copy it there, and opens the pull request", async () => {
    const { ask, writes } = fakeGitHub(REPOSITORY);
    const copied: string[] = [];
    const results = await proposeNewCopies(ask, "us/app", (config, workflow, branch) => copied.push(`${workflow} ${branch} ${copies(config)[0]!.ref}`));
    assert.deepEqual(results, ["cognee: the pull request", "anima: up to date"]);
    assert.deepEqual(copied, ["cognee copybara/cognee v1.6.17"]);
    assert.equal(writes().length, 3);
    assert.match(writes()[2]!, /"title":"chore: copy cognee v1.6.17"/);
});

test("brings the open pull request up to date instead of opening another", async () => {
    const { ask, writes } = fakeGitHub({
        ...REPOSITORY,
        "GET repos/us/app/pulls?state=open&head=us:copybara/cognee": [200, [{ number: 7, html_url: "the open one" }]],
        "PATCH repos/us/app/pulls/7": [200, {}],
    });
    assert.deepEqual(await proposeNewCopies(ask, "us/app", () => {}), ["cognee: the open one now holds v1.6.17", "anima: up to date"]);
    assert.ok(writes().every((each) => !each.startsWith("POST repos/us/app/pulls")));
});

test("leaves a repository without copy.bara.sky alone", async () => {
    const { ask, writes } = fakeGitHub({ "GET repos/us/app": [200, { default_branch: "main" }] });
    assert.deepEqual(await proposeNewCopies(ask, "us/app", () => {}), []);
    assert.deepEqual(writes(), []);
});
