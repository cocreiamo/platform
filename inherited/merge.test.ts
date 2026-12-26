// `mise run merge`, with a real git that pushes to a real repository beside it, and a GitHub that the test plays:
// it shows the new commit of a pull request a moment after the push, as GitHub does.
//
// On 2026-12-25 the two steps were done by hand in the wrong order: `/trunk merge` was written before the push had
// landed, and the queue took the commit before it.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runInTest } from "../lib/run-in-test.ts";
import { merge, type Programs } from "./merge.ts";

/** A clone on a branch with one commit that origin does not have yet, and the pull request of that branch at GitHub. */
function clone(branch = "fix/an-empty-cart") {
    const origin = mkdtempSync(join(tmpdir(), "merge-origin-"));
    const folder = mkdtempSync(join(tmpdir(), "merge-clone-"));
    const inFolder = (cwd: string, ...args: string[]): string => {
        const done = runInTest("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd });
        if (done.status !== 0) throw new Error(`git ${args.join(" ")}: ${done.output}`);
        return done.stdout.trim();
    };
    const git = (...args: string[]) => inFolder(folder, ...args);
    inFolder(origin, "init", "--quiet", "--bare", "--initial-branch=main");
    git("init", "--quiet", "--initial-branch=main");
    git("remote", "add", "origin", origin);
    writeFileSync(join(folder, "cart.ts"), "0\n");
    git("add", "cart.ts");
    git("commit", "--quiet", "--message=feat: a cart");
    git("push", "--quiet", "origin", "main");
    if (branch !== "main") git("checkout", "--quiet", "-b", branch);
    const before = git("rev-parse", "HEAD");
    writeFileSync(join(folder, "cart.ts"), "1\n");
    git("commit", "--quiet", "--all", "--message=fix: an empty cart costs nothing");

    const did: string[] = [];
    const github = {
        /** The pull request as GitHub shows it; nothing when the branch has none. */
        pull: { number: 7, state: "OPEN", url: "https://github.com/us/shop/pull/7", headRefOid: before } as { number: number; state: string; url: string; headRefOid: string } | undefined,
        /** How many times GitHub is asked before it shows what origin holds. */
        lag: 2,
        comments: [] as { on: string; body: string; head: string }[],
    };
    const programs: Programs = {
        git: (args) => {
            did.push(`git ${args[0]}`);
            return git(...args);
        },
        gh: (args) => {
            did.push(`gh ${args.slice(0, 2).join(" ")}`);
            if (args[0] === "pr" && args[1] === "view") {
                if (github.pull === undefined) return { status: 1, output: "" };
                const pushed = inFolder(origin, "for-each-ref", "--format=%(objectname)", `refs/heads/${args[2]}`);
                if (pushed !== "" && github.lag-- <= 0) github.pull.headRefOid = pushed;
                return { status: 0, output: JSON.stringify(github.pull) };
            }
            if (args[0] === "pr" && args[1] === "comment") {
                github.comments.push({ on: args[2] ?? "", body: args[args.indexOf("--body") + 1] ?? "", head: github.pull?.headRefOid ?? "" });
                return { status: 0, output: "" };
            }
            throw new Error(`the test plays no \`gh ${args.join(" ")}\``);
        },
    };
    return { folder, git, github, programs, did, before, pushed: () => inFolder(origin, "for-each-ref", "--format=%(objectname)", `refs/heads/${branch}`) };
}

const QUICK = { seconds: 2, pause: 1 };

test("it pushes, waits until the pull request shows the commit that was pushed, and only then asks the merge queue", async () => {
    const { git, github, programs, did, pushed } = clone();
    const head = git("rev-parse", "HEAD");
    const said = await merge(programs, QUICK);
    assert.equal(pushed(), head);
    // The queue was asked once, when the pull request showed this commit: not the one before.
    assert.deepEqual(github.comments, [{ on: "7", body: "/trunk merge", head }]);
    assert.deepEqual(did.filter((each) => each === "git push" || each.startsWith("gh")), ["git push", "gh pr view", "gh pr view", "gh pr view", "gh pr comment"]);
    assert.equal(said, `https://github.com/us/shop/pull/7 shows ${head.slice(0, 7)}, and the merge queue was asked for it`);
});

test("when the pull request never shows the commit, the queue is not asked, and the two commits are named", async () => {
    const { git, github, programs, before } = clone();
    github.lag = Number.POSITIVE_INFINITY;
    const head = git("rev-parse", "HEAD");
    await assert.rejects(merge(programs, { seconds: 0.05, pause: 5 }), new RegExp(`^Error: After 0\\.05 seconds https://github\\.com/us/shop/pull/7 still shows ${before.slice(0, 7)} as its last commit, and ${head.slice(0, 7)} was pushed: the merge queue was not asked\\. Run this again`));
    assert.deepEqual(github.comments, []);
});

test("a branch with no pull request is pushed, and the queue is not asked: the pull request is opened by its author", async () => {
    const { github, programs, pushed, git } = clone();
    github.pull = undefined;
    await assert.rejects(merge(programs, QUICK), /^Error: fix\/an-empty-cart is pushed and has no pull request: open it \(gh pr create\), then run this again$/);
    assert.equal(pushed(), git("rev-parse", "HEAD"));
    assert.deepEqual(github.comments, []);
});

test("a pull request that is closed or merged already is left alone", async () => {
    for (const state of ["CLOSED", "MERGED"]) {
        const { github, programs } = clone();
        assert.ok(github.pull);
        github.pull.state = state;
        await assert.rejects(merge(programs, QUICK), new RegExp(`^Error: https://github\\.com/us/shop/pull/7 is ${state.toLowerCase()}: the merge queue takes an open pull request`));
        assert.deepEqual(github.comments, []);
    }
});

test("nothing is pushed from main, from no branch, or while a change of a file is not committed: the queue would get less than the author thinks", async () => {
    const onMain = clone("main");
    await assert.rejects(merge(onMain.programs, QUICK), /^Error: This is main: a change reaches main through a branch and its pull request$/);
    const detached = clone();
    detached.git("checkout", "--quiet", "--detach");
    await assert.rejects(merge(detached.programs, QUICK), /^Error: No branch is checked out here: check out the branch of the pull request$/);
    const unfinished = clone();
    writeFileSync(join(unfinished.folder, "cart.ts"), "2\n");
    await assert.rejects(merge(unfinished.programs, QUICK), /^Error: A change is not committed \(cart\.ts\): the pull request would go to the queue without it\. Commit it, or put it aside \(git stash\), then run this again$/);
    // A file that git does not know is nobody's change yet.
    const withANote = clone();
    writeFileSync(join(withANote.folder, "notes.txt"), "x\n");
    await merge(withANote.programs, QUICK);
    for (const each of [onMain, detached, unfinished]) {
        assert.ok(!each.did.includes("git push"), each.did.join(", "));
        assert.deepEqual(each.github.comments, []);
    }
});
