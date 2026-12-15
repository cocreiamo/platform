import assert from "node:assert/strict";
import { test } from "node:test";
import { forks, proposeUpdate } from "../lib/propose-updates.ts";
import { fakeGitHub } from "./fake-github.ts";

const BEHIND = {
    "GET repos/us/app": [200, { default_branch: "main", parent: { full_name: "them/app", default_branch: "master" } }],
    "GET repos/us/app/compare/main...them:master": [200, { ahead_by: 3 }],
    "GET repos/them/app/commits/master": [200, { sha: "new" }],
    "GET repos/us/app/pulls?state=open&head=us:update-from-upstream": [200, []],
    "POST repos/us/app/pulls": [201, { html_url: "the pull request" }],
} satisfies Record<string, [number, unknown]>;

test("takes the forks only, and not the archived ones", async () => {
    const repositories = [
        { full_name: "us/fork", fork: true, archived: false },
        { full_name: "us/old", fork: true, archived: true },
        { full_name: "us/ours", fork: false, archived: false },
    ];
    assert.deepEqual(await forks(fakeGitHub({ "GET installation/repositories?per_page=100&page=1": [200, { repositories }] }).ask), ["us/fork"]);
});
test("does nothing when there is nothing new", async () => {
    const { ask, writes } = fakeGitHub({ ...BEHIND, "GET repos/us/app/compare/main...them:master": [200, { ahead_by: 0 }] });
    assert.equal(await proposeUpdate(ask, "us/app"), "up to date");
    assert.deepEqual(writes(), []);
});
test("creates the branch and opens the pull request", async () => {
    const { ask, writes } = fakeGitHub({ ...BEHIND, "POST repos/us/app/git/refs": [201, {}] });
    assert.equal(await proposeUpdate(ask, "us/app"), "the pull request");
    assert.equal(writes().length, 3);
});
test("moves the open pull request forward instead of opening another", async () => {
    const { ask, writes } = fakeGitHub({
        ...BEHIND,
        "PATCH repos/us/app/git/refs/heads/update-from-upstream": [200, {}],
        "GET repos/us/app/pulls?state=open&head=us:update-from-upstream": [200, [{}]],
    });
    assert.match(await proposeUpdate(ask, "us/app"), /now holds 3 commits/);
    assert.deepEqual(writes(), ['PATCH repos/us/app/git/refs/heads/update-from-upstream {"sha":"new","force":true}']);
});
test("says so when it cannot write the branch", async () => {
    await assert.rejects(proposeUpdate(fakeGitHub(BEHIND).ask, "us/app"), /Cannot write the branch/);
});
