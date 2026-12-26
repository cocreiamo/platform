// check:tested: a pull request that corrects something brings the test that would have caught it. A commit whose
// message starts with `fix` asks for it; any other kind does not. When no test can be written, a commit of the pull
// request says why, on a line of its own: `No-test: <the reason>`. The reason is for the reader of the history.
//
// What it proves: that the pull request added or changed a file of tests. Not that the test fails without the fix,
// and not that the reason is a good one.
//
// It reads git alone: the commits that the branch has and main at origin has not. On the branch of an author that
// is one pull request. The merge queue tests several together, on a branch made of one merge for each, and there
// each is asked for itself.
import { run } from "../lib/run.ts";

export interface PullRequest {
    /** Its commits that are not merges: the first seven characters of each, and its whole message. */
    commits: { id: string; message: string }[];
    /** The files it adds or changes. One that it only takes away is not here. */
    files: string[];
}

const FOLDER_OF_TESTS = /(^|\/)(tests?|__tests__|acceptance)\//;
const NAMED_AS_A_TEST = /^test([._-][^/]*)?\.[A-Za-z0-9]+$|[._-](test|spec)\.[A-Za-z0-9]+$|[a-z0-9]Tests?\.[A-Za-z0-9]+$|\.tftest\.(hcl|json)$/;

/** Whether a file is one of tests: its name says so (cart.test.ts, cart_test.go, test_cart.py, CartTest.php, records.tftest.hcl), or a folder above it does (tests/, __tests__/, acceptance/). */
export function isFileOfTests(path: string): boolean {
    return FOLDER_OF_TESTS.test(path) || NAMED_AS_A_TEST.test(path.slice(path.lastIndexOf("/") + 1));
}

const subject = (message: string) => (message.split("\n", 1)[0] ?? "").trim();
const isFix = (message: string) => /^fix(\([^)]*\))?!?: /.test(subject(message));
const saysWhy = (message: string) => /^No-test: \S/m.test(message);

/** One line for each pull request that has a fix, no test and no reason; nothing when every fix brings its test. */
export function untested(pullRequests: PullRequest[]): string[] {
    return pullRequests.flatMap(({ commits, files }) => {
        const fix = commits.find(({ message }) => isFix(message));
        if (fix === undefined || files.some(isFileOfTests) || commits.some(({ message }) => saysWhy(message))) return [];
        return [`\`${subject(fix.message)}\` (${fix.id}) is a fix, and its pull request changes no test: a fix brings the test that would have caught the fault. Add that test, or write in a commit of the pull request, on a line of its own, why there is none: \`No-test: <the reason>\``];
    });
}

/**
 * The pull requests that the checkout of `repository` holds and `main` does not; nothing when this clone has no
 * `main` to compare with.
 *
 * A branch whose own commits are all merges of something that main does not hold is the work of the merge queue, or
 * of GitHub when it tries a pull request: each merge brought one pull request in. That is read twice at most, for
 * the merge of GitHub and under it the merges of the queue; below that, and everywhere else, a branch is one pull
 * request, whatever it merged.
 */
export function pullRequests(repository: string, main = "refs/remotes/origin/main"): PullRequest[] | undefined {
    const git = (args: string[], accept = [0]) => run("git", args, { cwd: repository, capture: true, accept });
    if (git(["rev-parse", "--verify", "--quiet", `${main}^{commit}`], [0, 1]).status !== 0) return undefined;
    const onMain = (commit: string) => git(["merge-base", "--is-ancestor", commit, main], [0, 1]).status === 0;
    const heads = (tip: string, depth: number): string[] => {
        const own = git(["rev-list", "--first-parent", "--parents", `${main}..${tip}`]).output.split("\n").filter(Boolean).map((line) => line.split(" "));
        const broughtIn = own.flatMap(([, , second, ...more]) => (second !== undefined && more.length === 0 && !onMain(second) ? [second] : []));
        return depth < 2 && own.length > 0 && broughtIn.length === own.length ? broughtIn.toReversed().flatMap((head) => heads(head, depth + 1)) : [tip];
    };
    return heads("HEAD", 0).map((head) => ({
        commits: git(["log", "--no-merges", "--format=%H%x00%B%x01", `${main}..${head}`]).output.split("\x01").map((each) => each.trim()).filter(Boolean).map((each) => {
            const [id = "", message = ""] = each.split("\0");
            return { id: id.slice(0, 7), message };
        }),
        files: git(["diff", "--name-only", "--no-renames", "--diff-filter=AM", "-z", `${main}...${head}`]).output.split("\0").filter(Boolean),
    }));
}
