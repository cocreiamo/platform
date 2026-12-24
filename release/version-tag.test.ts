import assert from "node:assert/strict";
import { test } from "node:test";
import { createTag, tokenGiven, type Wanted } from "./version-tag.ts";
import { fakeGitHub } from "../lib/fake-github.ts";

const TESTED = "a".repeat(40);
const LATER = "b".repeat(40);
const wanted: Wanted = { repository: "o/r", version: "v8.3.0", commit: TESTED, notes: "Nothing to do.\n", tagger: { name: "somebody", email: "1+somebody@users.noreply.github.com", date: "2026-12-24T00:00:00Z" } };

const ref = (commit: string) => [200, { object: { sha: commit } }] as [number, unknown];
const MAIN = "GET repos/o/r/git/ref/heads/main";
const GREEN = "GET repos/o/r/git/ref/heads/main-green";
const TAG = "GET repos/o/r/git/ref/tags/v8.3.0";
const OBJECT = "POST repos/o/r/git/tags";
const REF = "POST repos/o/r/git/refs";
const asIs = { [MAIN]: ref(TESTED), [GREEN]: ref(TESTED), [OBJECT]: [201, { sha: "the-tag" }] as [number, unknown], [REF]: [201, {}] as [number, unknown] };

test("creates the tag on the tested commit, with the notes as its message and who asked as its author", async () => {
    const { ask, writes } = fakeGitHub(asIs);
    assert.equal(await createTag(ask, wanted), `v8.3.0 is at ${TESTED}: the release follows by itself`);
    assert.deepEqual(writes(), [
        `POST repos/o/r/git/tags ${JSON.stringify({ tag: "v8.3.0", message: "Nothing to do.\n", object: TESTED, type: "commit", tagger: wanted.tagger })}`,
        'POST repos/o/r/git/refs {"ref":"refs/tags/v8.3.0","sha":"the-tag"}',
    ]);
});

test("what changed while the release waited for its approval refuses it, and nothing is written", async () => {
    const cases: [string, Record<string, [number, unknown]>, RegExp][] = [
        ["main moved", { ...asIs, [MAIN]: ref(LATER) }, new RegExp(`^main is at ${LATER} now, and the release was asked and approved for ${TESTED}: nothing was tagged\\. Ask again$`)],
        ["main-green moved", { ...asIs, [GREEN]: ref(LATER) }, new RegExp(`^main-green is at ${LATER} now, .*nothing was tagged`)],
        ["main-green is gone", { [MAIN]: ref(TESTED) }, /^Cannot read main-green: GitHub answered 404/],
        ["the tag exists", { ...asIs, [TAG]: ref(LATER) }, /^v8\.3\.0 exists already, and a version is never made twice: nothing was tagged$/],
        ["GitHub does not say whether the tag exists", { ...asIs, [TAG]: [500, { message: "down" }] }, /^Cannot read whether v8\.3\.0 exists: GitHub answered 500 down$/],
    ];
    for (const [what, answers, line] of cases) {
        const { ask, writes } = fakeGitHub(answers);
        await assert.rejects(createTag(ask, wanted), (error: Error) => line.test(error.message), what);
        assert.deepEqual(writes(), [], what);
    }
});

test("what is not a version, or has no notes, is never tagged, whatever the job before said", async () => {
    for (const changed of [{ version: "v8.3" }, { version: "v8.3.0-rc.1" }, { version: "main" }, { notes: " " }, { commit: "main" }]) {
        const { ask, asked } = fakeGitHub(asIs);
        await assert.rejects(createTag(ask, { ...wanted, ...changed }), /is not a version such as v1\.2\.3|notes are empty|is not a commit/);
        assert.deepEqual(asked, []);
    }
});

test("while the rules of the tags do not let the identity through, the job ends with one line that says where to declare it", async () => {
    const refusedByTheRuleset = { message: "Repository rule violations found\n\nCannot create ref due to creations being restricted.\n\n", status: "422" };
    for (const status of [422, 403]) {
        const { ask } = fakeGitHub({ ...asIs, [REF]: [status, refusedByTheRuleset] });
        await assert.rejects(createTag(ask, wanted), (error: Error) => {
            assert.match(error.message, /^The identity `release` may not create v8\.3\.0: the ruleset of the tags `v\*` does not let the App of the credential broker through\. cocreiamo\/organization declares who may \(README, "Working here"\)\. Nothing was released$/);
            return !error.message.includes("\n");
        });
    }
    // Another refusal is said as GitHub says it.
    const { ask } = fakeGitHub({ ...asIs, [REF]: [422, { message: "Reference already exists" }] });
    await assert.rejects(createTag(ask, wanted), { message: "Cannot create v8.3.0: GitHub answered 422 Reference already exists" });
});

test("while the broker gives no token for the identity, the job ends with one line that says where to declare it", () => {
    for (const none of [undefined, ""]) {
        assert.throws(() => tokenGiven(none), { message: 'The credential broker gave no token for the identity `release`: the step before says why. cocreiamo/organization declares who gets it (README, "Working here"). Nothing was released' });
    }
    assert.equal(tokenGiven("ghs_x"), "ghs_x");
});
