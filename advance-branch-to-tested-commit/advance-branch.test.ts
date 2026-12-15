import assert from "node:assert/strict";
import { test } from "node:test";
import { advanceBranch } from "./advance-branch.ts";
import { fakeGitHub } from "../lib/fake-github.ts";

const REF = "GET repos/o/r/git/ref/heads/main-green";
const COMPARE = "GET repos/o/r/compare/main-green...new";

test("creates the branch the first time", async () => {
    const { ask, writes } = fakeGitHub({ "POST repos/o/r/git/refs": [201, {}] });
    await advanceBranch(ask, "o/r", "main-green", "new");
    assert.deepEqual(writes(), ['POST repos/o/r/git/refs {"ref":"refs/heads/main-green","sha":"new"}']);
});
test("moves it forward, never by force", async () => {
    const { ask, writes } = fakeGitHub({ [REF]: [200, {}], [COMPARE]: [200, { status: "ahead" }], "PATCH repos/o/r/git/refs/heads/main-green": [200, {}] });
    await advanceBranch(ask, "o/r", "main-green", "new");
    assert.deepEqual(writes(), ['PATCH repos/o/r/git/refs/heads/main-green {"sha":"new","force":false}']);
});
for (const status of ["identical", "behind"]) {
    test(`leaves it alone when the commit is ${status}`, async () => {
        const { ask, writes } = fakeGitHub({ [REF]: [200, {}], [COMPARE]: [200, { status }] });
        await advanceBranch(ask, "o/r", "main-green", "new");
        assert.deepEqual(writes(), []);
    });
}
test("refuses a branch with commits of its own", async () => {
    const { ask, writes } = fakeGitHub({ [REF]: [200, {}], [COMPARE]: [200, { status: "diverged" }] });
    await assert.rejects(advanceBranch(ask, "o/r", "main-green", "new"), /not on main/);
    assert.deepEqual(writes(), []);
});
test("does not take an error of GitHub for a missing branch", async () => {
    const { ask, writes } = fakeGitHub({ [REF]: [500, { message: "down" }] });
    await assert.rejects(advanceBranch(ask, "o/r", "main-green", "new"), /500/);
    assert.deepEqual(writes(), []);
});
test("never moves main", async () => {
    await assert.rejects(advanceBranch(fakeGitHub({}).ask, "o/r", "main", "new"), /pull request/);
});
