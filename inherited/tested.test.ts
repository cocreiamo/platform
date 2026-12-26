// check:tested, run as a repository runs it, in repositories that a real git made: the branch of an author before
// a push, and the branch that the merge queue builds, where the check is the one that counts.
//
// Of the 38 pull requests named `fix` that the platform merged from 2026-12-15 to 2026-12-25, 36 corrected within a
// day a file of an earlier pull request; of the last 40 with a `fix` commit, 11 changed no test.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { runInTest } from "../lib/run-in-test.ts";
import { isFileOfTests } from "./tested.ts";

const task = join(import.meta.dirname, "tasks/check/tested.ts");

/** A repository whose main has one commit, which `origin` has too. */
function repository() {
    const folder = mkdtempSync(join(tmpdir(), "check-tested-"));
    const git = (...args: string[]): string => {
        const done = runInTest("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: folder });
        assert.equal(done.status, 0, `git ${args.join(" ")}: ${done.output}`);
        return done.stdout.trim();
    };
    const write = (files: Record<string, string | null>) => {
        for (const [path, text] of Object.entries(files)) {
            if (text === null) rmSync(join(folder, path));
            else {
                mkdirSync(dirname(join(folder, path)), { recursive: true });
                writeFileSync(join(folder, path), text);
            }
        }
        git("add", "--all");
    };
    git("init", "--quiet", "--initial-branch=main");
    write({ "src/cart.ts": "export const total = 0;\n", "src/cart.test.ts": "// the tests of the cart\n" });
    git("commit", "--quiet", "--message=feat: a cart");
    const published = () => git("update-ref", "refs/remotes/origin/main", "refs/heads/main");
    published();
    return {
        folder, git, published,
        /** One commit on the branch that is checked out. */
        commit(message: string, files: Record<string, string | null>): string {
            write(files);
            git("commit", "--quiet", `--message=${message}`);
            return git("rev-parse", "--short=7", "HEAD");
        },
        /** A branch from main as origin has it. */
        branch: (name: string) => git("checkout", "--quiet", "-b", name, "refs/remotes/origin/main"),
        /** One merge commit for each branch, on `onto`, from `from`: how the queue builds what it tests, and how GitHub tries a pull request. */
        merge(onto: string, from: string, ...branches: string[]) {
            git("checkout", "--quiet", "-B", onto, from);
            for (const branch of branches) git("merge", "--quiet", "--no-ff", `--message=Merge ${branch} into ${onto}`, branch);
        },
        check: () => runInTest("node", [task], { cwd: folder }),
    };
}

const FIX = { "src/cart.ts": "export const total = 1;\n" };
const TEST = { "src/cart.test.ts": "// the tests of the cart, and of an empty one\n" };

function passes(repo: ReturnType<typeof repository>, why = ""): void {
    const { status, output } = repo.check();
    assert.equal(status, 0, `${why}: ${output}`);
    assert.equal(output, "", why);
}

test("a pull request with a fix and no test fails, and says which commit, and the two ways to go on", () => {
    const repo = repository();
    repo.branch("fix/an-empty-cart");
    const fix = repo.commit("fix: an empty cart costs nothing", FIX);
    const { status, output } = repo.check();
    assert.equal(status, 1, output);
    assert.equal(output, `\`fix: an empty cart costs nothing\` (${fix}) is a fix, and its pull request changes no test: a fix brings the test that would have caught the fault. Add that test, or write in a commit of the pull request, on a line of its own, why there is none: \`No-test: <the reason>\`\n`);
});

test("the same fix passes with a test, in its commit or in another of the pull request", () => {
    const together = repository();
    together.branch("fix/an-empty-cart");
    together.commit("fix: an empty cart costs nothing", { ...FIX, ...TEST });
    passes(together);
    const apart = repository();
    apart.branch("fix/an-empty-cart");
    apart.commit("test: an empty cart", TEST);
    apart.commit("fix(cart)!: an empty cart costs nothing", FIX);
    passes(apart);
});

test("a fix with no test passes when a commit of the pull request says why, and a line that gives no reason says nothing", () => {
    const repo = repository();
    repo.branch("fix/the-digest");
    repo.commit("fix: the job names the image that has Node 26\n\nNo-test: the digest is a value that only a run in the image proves", FIX);
    passes(repo);
    const silent = repository();
    silent.branch("fix/the-digest");
    silent.commit("fix: the job names the image that has Node 26\n\nNo-test:", FIX);
    silent.commit("docs: say it\n\nno-test: lower case is not the line, and No-test: in a sentence is not either", { "README.md": "x\n" });
    assert.equal(silent.check().status, 1);
});

test("only a fix is asked for its test: any other kind of commit passes without one", () => {
    const repo = repository();
    repo.branch("feat/a-wish-list");
    for (const kind of ["feat", "docs", "refactor", "chore(deps)", "perf", "ci", "build", "style", "revert", "test"]) repo.commit(`${kind}: something`, { [`src/${kind.replace(/\W/g, "-")}.ts`]: "x\n" });
    // A word that starts like `fix` is another word.
    repo.commit("fixture: a name that is no kind of commit", { "src/other.ts": "x\n" });
    passes(repo);
});

test("a test that the pull request takes away is not the test of its fix", () => {
    const repo = repository();
    repo.branch("fix/an-empty-cart");
    repo.commit("fix: an empty cart costs nothing", { ...FIX, "src/cart.test.ts": null });
    assert.equal(repo.check().status, 1);
});

test("the fixes that main already holds are not of this pull request, also when the branch merged main since", () => {
    const repo = repository();
    repo.branch("feat/a-wish-list");
    repo.commit("feat: a wish list", { "src/wishes.ts": "x\n" });
    // Somebody's fix reached main meanwhile, with no test and its reason; the branch brings main in.
    repo.git("checkout", "--quiet", "main");
    repo.commit("fix: a typo in the footer\n\nNo-test: a word", { "src/footer.ts": "x\n" });
    repo.commit("fix: another, from before the rule", { "src/header.ts": "x\n" });
    repo.published();
    repo.git("checkout", "--quiet", "feat/a-wish-list");
    repo.git("merge", "--quiet", "--no-ff", "--message=Merge main", "main");
    passes(repo);
    // On main itself, as after a merge, there is nothing to ask.
    repo.git("checkout", "--quiet", "main");
    passes(repo, "main");
});

test("in the merge queue each pull request is asked for itself: the test of another one, tested together, does not cover a fix", () => {
    const repo = repository();
    repo.branch("fix/an-empty-cart");
    const fix = repo.commit("fix: an empty cart costs nothing", FIX);
    repo.branch("feat/a-wish-list");
    repo.commit("feat: a wish list", { "src/wishes.ts": "x\n", "src/wishes.test.ts": "x\n" });
    repo.branch("fix/the-footer");
    repo.commit("fix: the footer names the year", { "src/footer.ts": "x\n", "tests/footer.ts": "x\n" });
    // The branch of the queue, and on it the merge that GitHub tries for the pull request of the queue: what the job checks out.
    repo.merge("trunk-merge/pr-7/0a1b", "refs/remotes/origin/main", "feat/a-wish-list", "fix/an-empty-cart", "fix/the-footer");
    for (const checkedOut of ["trunk-merge/pr-7/0a1b", "pull/9/merge"]) {
        if (checkedOut === "pull/9/merge") repo.merge(checkedOut, "refs/remotes/origin/main", "trunk-merge/pr-7/0a1b");
        const { status, output } = repo.check();
        assert.equal(status, 1, `${checkedOut}: ${output}`);
        assert.match(output, new RegExp(`^\`fix: an empty cart costs nothing\` \\(${fix}\\) is a fix, and its pull request changes no test`), checkedOut);
        assert.equal(output.trim().split("\n").length, 1, "the fix of the footer has its test, and is not named");
    }
    // The same three once the fix has its test.
    repo.git("checkout", "--quiet", "fix/an-empty-cart");
    repo.commit("test: an empty cart", TEST);
    repo.merge("trunk-merge/pr-8/0a1b", "refs/remotes/origin/main", "feat/a-wish-list", "fix/an-empty-cart", "fix/the-footer");
    repo.merge("pull/10/merge", "refs/remotes/origin/main", "trunk-merge/pr-8/0a1b");
    passes(repo);
});

test("a pull request that itself holds a merge is still one pull request", () => {
    const repo = repository();
    repo.branch("test/an-empty-cart");
    repo.commit("test: an empty cart", TEST);
    repo.branch("fix/an-empty-cart");
    repo.commit("fix: an empty cart costs nothing", FIX);
    repo.git("merge", "--quiet", "--no-ff", "--message=Merge the test", "test/an-empty-cart");
    passes(repo);
});

test("a repository that has no main at origin yet has nothing to compare, and says so without failing", () => {
    const repo = repository();
    repo.git("update-ref", "-d", "refs/remotes/origin/main");
    repo.commit("fix: before the first push", FIX);
    const { status, output } = repo.check();
    assert.equal(status, 0, output);
    assert.equal(output, "check:tested compared nothing: this clone has no origin/main, the branch that a pull request is read against\n");
});

test("a test is a file whose name says so, or that is in a folder of tests, in any language", () => {
    for (const path of ["src/cart.test.ts", "cart.spec.js", "provide/state-bucket.test.ts", "tests/cart.py", "test/cart.rb", "src/__tests__/cart.tsx", "pkg/cart_test.go", "test_cart.py", "app/test_cart.py", "components/domain/tests/records.tftest.hcl", "runner-node/acceptance/github_side.ts", "theme/tests/CartTest.php", "src/CartTest.php", "provide/test.ts", "provide/test-look.ts"]) {
        assert.ok(isFileOfTests(path), path);
    }
    for (const path of ["src/cart.ts", "README.md", "src/contest.ts", "src/latest.ts", "testimonials/index.html", "src/attest.ts", ".github/workflows/verify.yml", "protest/x.ts", "src/testing.ts", "src/Contest.php"]) {
        assert.ok(!isFileOfTests(path), path);
    }
});
