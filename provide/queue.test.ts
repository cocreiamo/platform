// The plan that main applies is the one that the merge queue made. This file follows a change from the queue to main,
// with a real git and the commits as the queue and GitHub were seen to make them, and asks one thing: does the queue
// leave a plan where the job Provide on main looks?
//
// Seen on 2026-12-25, with the release that skipped Read on the pull request of an author: such a pull request, with
// no label, reached main, and Provide failed there with `artifact not found`. No plan had been kept under any name
// that main asks for. The first test below is that change.
//
// What is taken from others, and not proven here:
// - the queue (Trunk) builds its branch from main with one merge for each pull request it tests, and a pull request
//   of its own from that branch; then GitHub merges each pull request into main with a merge commit, in the same
//   order, one push each. Seen on 2026-12-25 for one pull request and for two together: the last merge on main had
//   the tree of the commit that the queue tested;
// - Atmos 1.235.1 keeps a plan under the commit that is checked out, with a second name for the tree of that commit;
//   on main it asks for the commit, then for its tree, then for the last commit of the pull request that GitHub
//   merged as that commit (pkg/ci/plugins/terraform/planfile_resolution.go and planfile_tree.go of its source).
//   test-kept-plan.ts proves the rest with the real Atmos: that a plan kept under a commit is the one applied there,
//   and that one that is no longer true is refused.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { changedFiles } from "../lifecycle/changed-files.ts";
import { jobsFor } from "../lifecycle/lifecycle.ts";
import { runInTest } from "../lib/run-in-test.ts";
import { DEPTH_OF_THE_QUEUE, keepUnder, testedTogether } from "./queue.ts";

const DECLARED = "version: 1\ndomain: { name: a.example, records: {} }\n";

/** A repository whose main has one commit, with what git needs to commit in it. */
function repository() {
    const origin = mkdtempSync(join(tmpdir(), "queue-origin-"));
    const inFolder = (cwd: string, ...args: string[]): string => {
        const done = runInTest("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd });
        assert.equal(done.status, 0, `git ${args.join(" ")}: ${done.output}`);
        return done.stdout.trim();
    };
    const git = (...args: string[]) => inFolder(origin, ...args);
    git("init", "--quiet", "--initial-branch=main");
    writeFileSync(join(origin, "resources.yaml"), DECLARED);
    git("add", "--all");
    git("commit", "--quiet", "--message=first");
    return {
        git,
        commit: (name: string) => git("rev-parse", `${name}^{commit}`),
        tree: (name: string) => git("rev-parse", `${name}^{tree}`),
        /** The pull request of an author: a branch from main as it is now, with one commit that writes one file. */
        pullRequest(branch: string, file: string, content: string): string {
            git("checkout", "--quiet", "-b", branch, "main");
            writeFileSync(join(origin, file), content);
            git("add", "--all");
            git("commit", "--quiet", `--message=${branch}`);
            return git("rev-parse", "HEAD");
        },
        /** One merge commit for each branch, on `onto`: how the queue builds what it tests, and how GitHub merges into main. */
        merge(onto: string, from: string, ...branches: string[]): string[] {
            git("checkout", "--quiet", "-B", onto, from);
            return branches.map((branch) => {
                git("merge", "--quiet", "--no-ff", `--message=Merge ${branch} into ${onto}`, branch);
                return git("rev-parse", "HEAD");
            });
        },
        /** A clone as a job makes it: of one commit and as many before it as asked, holding no content, with nothing more to fetch. */
        clone(of: string, depth: number): string {
            const clone = mkdtempSync(join(tmpdir(), "queue-clone-"));
            git("branch", "--force", "cloned", of);
            inFolder(origin, "clone", "--quiet", "--no-checkout", `--depth=${depth}`, "--filter=blob:none", "--branch=cloned", `file://${origin}`, clone);
            inFolder(clone, "remote", "set-url", "origin", "file:///nowhere");
            return clone;
        },
    };
}

type Repository = ReturnType<typeof repository>;

/** The names under which the plan of the queue is kept: by Atmos for the commit it tested and for its tree, and by provide.ts for each pull request tested there. */
function keptByTheQueue(repo: Repository, tested: string, base: string): string[] {
    return [tested, repo.tree(tested), ...testedTogether(repo.clone(tested, DEPTH_OF_THE_QUEUE), base)];
}

/** The names that Atmos asks for on main, in its order: the commit, its tree, and the last commit of the pull request merged as it. */
const askedOnMain = (repo: Repository, merge: string): string[] => [merge, repo.tree(merge), repo.commit(`${merge}^2`)];

const QUEUE = { name: "pull_request", ref: "refs/pull/9/merge", actor: "trunk-io[bot]", headRef: "trunk-merge/pr-1/0a1b", do: "", day: "", old: "", new: "" };
const MAIN = { name: "push", ref: "refs/heads/main", actor: "trunk-io[bot]", headRef: "", do: "", day: "", old: "", new: "" };

test("a change of an author with no label, merged through the queue, leaves a plan where Provide on main looks", () => {
    const repo = repository();
    const base = repo.commit("main");
    const head = repo.pullRequest("feat/a-shop", "resources.yaml", `${DECLARED}# a shop\n`);
    // Nothing is planned on the pull request of the author: reported-checks.test.ts proves that Read does not start there.
    const [tested] = repo.merge("trunk-merge/pr-1/0a1b", base, "feat/a-shop");
    // The pull request of the queue: Read sees the change of the declaration, and asks for the plan.
    const [mergeThatGitHubTries] = repo.merge("pull/9/merge", base, tested!);
    assert.deepEqual(changedFiles(repo.clone(mergeThatGitHubTries!, 2)), ["resources.yaml"]);
    assert.equal(jobsFor({ ...QUEUE, changed: ["resources.yaml"] }, DECLARED).provide, "true", "the queue plans what it will merge");
    const kept = keptByTheQueue(repo, tested!, base);
    // Main: one merge commit, which is not the commit that the queue tested and has its tree.
    const [merge] = repo.merge("main", base, "feat/a-shop");
    assert.notEqual(merge, tested);
    assert.equal(jobsFor({ ...MAIN, changed: changedFiles(repo.clone(merge!, 2)) }, DECLARED).provide, "true", "main asks for the apply");
    const asked = askedOnMain(repo, merge!);
    assert.ok(kept.includes(asked[1]!), "the plan is found by the tree, which is what was planned");
    assert.ok(kept.includes(asked[2]!), "and by the pull request that was merged");
    assert.deepEqual(asked[2], head);
    // What happened: with nothing planned by the queue, nothing that main asks for was kept.
    assert.ok(!asked.includes(tested!), "the commit that the queue tested is no name that main asks for");
});

test("of several changes tested together, each merge on main finds the plan of all of them", () => {
    const repo = repository();
    const base = repo.commit("main");
    const heads = [repo.pullRequest("feat/a-shop", "resources.yaml", `${DECLARED}# a shop\n`), repo.pullRequest("fix/a-typo", "README.md", "typo\n"), repo.pullRequest("feat/a-page", "page.html", "page\n")];
    const branches = ["feat/a-shop", "fix/a-typo", "feat/a-page"];
    const tested = repo.merge("trunk-merge/pr-1/0a1b", base, ...branches).at(-1)!;
    // Read of the queue compares main with all of them: the declaration changed, though not in the last one.
    const [mergeThatGitHubTries] = repo.merge("pull/9/merge", base, tested);
    assert.deepEqual(changedFiles(repo.clone(mergeThatGitHubTries!, 2)), ["README.md", "page.html", "resources.yaml"]);
    assert.deepEqual(testedTogether(repo.clone(tested, DEPTH_OF_THE_QUEUE), base), heads, "each pull request tested, the first merged first");
    const kept = keptByTheQueue(repo, tested, base);
    const merges = repo.merge("main", base, ...branches);
    assert.equal(repo.tree(merges.at(-1)!), repo.tree(tested), "the last merge is the tree that the queue tested");
    for (const [index, merge] of merges.entries()) {
        const asked = askedOnMain(repo, merge);
        assert.ok(asked.some((name) => kept.includes(name)), `merge ${index + 1} finds the plan`);
        // Only the last merge has the tree that was planned: the others find the plan by their pull request.
        assert.equal(kept.includes(asked[1]!), index === merges.length - 1, `merge ${index + 1}, by its tree`);
        assert.equal(asked[2], heads[index]);
    }
    // Main asks for the apply at the merge that changed the declaration, the first one here, and not at the others.
    assert.deepEqual(merges.map((merge) => jobsFor({ ...MAIN, changed: changedFiles(repo.clone(merge, 2)) }, DECLARED).provide), ["true", "", ""]);
});

test("the pull requests tested are read from the merges of the queue alone, and what cannot be read is refused", () => {
    const repo = repository();
    const base = repo.commit("main");
    const head = repo.pullRequest("feat/a-shop", "resources.yaml", `${DECLARED}# a shop\n`);
    // A pull request that itself holds a merge: only what the queue merged counts, not what the author merged before.
    repo.pullRequest("feat/a-page", "page.html", "page\n");
    const [holdingAMerge] = repo.merge("feat/a-page", "feat/a-page", "feat/a-shop");
    const [tested] = repo.merge("trunk-merge/pr-2/0a1b", base, "feat/a-page");
    assert.deepEqual(testedTogether(repo.clone(tested!, DEPTH_OF_THE_QUEUE), base), [holdingAMerge]);
    assert.notEqual(holdingAMerge, head);
    // A branch that the queue did not build this way: nothing is guessed.
    assert.throws(() => testedTogether(repo.clone(head, DEPTH_OF_THE_QUEUE), base), /is not a merge/);
    assert.throws(() => testedTogether(repo.clone(base, DEPTH_OF_THE_QUEUE), base), /holds nothing more than main/);
    // A clone that does not reach the commit of main where the queue started, and a text that is no commit.
    const far = repo.merge("trunk-merge/pr-3/0a1b", base, "feat/a-shop", "feat/a-page").at(-1)!;
    assert.throws(() => testedTogether(repo.clone(far, 1), base), /git rev-list ended with/);
    // A commit that the branch of the queue was not built from, here one that it merged: refused.
    assert.throws(() => testedTogether(repo.clone(far, DEPTH_OF_THE_QUEUE), head), /does not start at/);
    // What cannot be told: a commit of main older than the one where the queue started. A merge of main since then
    // is made as the queue makes its own, so the pull request merged there is named too. The plan is then kept
    // under one name more, which only a run of that old merge again would ask for, and it is compared as any other.
    const [later] = repo.merge("main", base, "feat/a-shop");
    const typo = repo.pullRequest("fix/a-typo", "README.md", "typo\n");
    const [onLaterMain] = repo.merge("trunk-merge/pr-4/0a1b", later!, "fix/a-typo");
    assert.deepEqual(testedTogether(repo.clone(onLaterMain!, DEPTH_OF_THE_QUEUE), later!), [typo]);
    assert.deepEqual(testedTogether(repo.clone(onLaterMain!, DEPTH_OF_THE_QUEUE), base), [head, typo]);
    for (const text of ["", "main", "--all", `${base} --all`]) assert.throws(() => testedTogether(repo.clone(far, DEPTH_OF_THE_QUEUE), text), /is not a commit/, text);
});

test("the plan is kept under a pull request with the command of Atmos that names the commit", () => {
    assert.deepEqual(keepUnder("domain", "0a1b"), ["terraform", "planfile", "upload", "domain", "--stack", "production", "--sha", "0a1b"]);
});

// Not proven here: that a job does what these lines say. No test here starts a job.
test("in the queue, Provide is given the history back to main and the commit where the queue started; elsewhere neither", () => {
    const { jobs } = parse(readFileSync(new URL("../.github/workflows/provide.yml", import.meta.url), "utf8")) as { jobs: { provide: { steps: { name?: string; uses?: string; with?: Record<string, unknown>; env?: Record<string, string> }[] } } };
    const checkout = jobs.provide.steps.find((step) => step.with?.path === "request")!;
    // The commit that the queue tested, not the merge that GitHub tries: its tree is the one that reaches main.
    assert.equal(checkout.with!.ref, "${{ github.event.pull_request.head.sha || github.sha }}");
    assert.equal(checkout.with!["fetch-depth"], `\${{ startsWith(github.head_ref, 'trunk-merge/') && ${DEPTH_OF_THE_QUEUE} || 1 }}`);
    const plan = jobs.provide.steps.find((step) => step.env?.PROJECT !== undefined)!;
    assert.equal(plan.env!.QUEUE_STARTED_FROM, "${{ startsWith(github.head_ref, 'trunk-merge/') && github.event.pull_request.base.sha || '' }}");
});
