// `mise run merge`: pushes the branch, waits until its pull request shows the commit that was pushed, and only then
// asks the merge queue for it, with the comment `/trunk merge`.
//
// The order is the point. GitHub shows a push on the pull request a moment later, and the queue takes the commit
// that the pull request shows when the comment arrives: a comment written at once after the push sends the commit
// before it. So this never writes the comment for another commit than the one it pushed, and says so when it
// could not.
//
// It does not open the pull request, whose title and text are the author's, and it does not wait for the merge.
import { Failure } from "../lib/task.ts";
import { until } from "../lib/until.ts";

export interface Programs {
    /** Runs git in the repository and gives what it wrote, trimmed. It throws when git fails. */
    git: (args: string[]) => string;
    /** Runs gh in the repository. A failure is an answer here: gh fails when the branch has no pull request. */
    gh: (args: string[]) => { status: number; output: string };
}

interface PullRequest { number: number; state: string; url: string; headRefOid: string }

const short = (commit: string) => commit.slice(0, 7);

/** Does it, and gives the line that says what was done. `patience` is how long GitHub gets to show the push. */
export async function merge({ git, gh }: Programs, patience: { seconds: number; pause: number } = { seconds: 120, pause: 2000 }): Promise<string> {
    const branch = git(["branch", "--show-current"]);
    if (branch === "") throw new Failure("No branch is checked out here: check out the branch of the pull request");
    if (branch === "main") throw new Failure("This is main: a change reaches main through a branch and its pull request");
    const unfinished = git(["diff", "--name-only", "HEAD"]).split("\n").filter(Boolean);
    if (unfinished.length > 0) throw new Failure(`A change is not committed (${unfinished.join(", ")}): the pull request would go to the queue without it. Commit it, or put it aside (git stash), then run this again`);

    const head = git(["rev-parse", "HEAD"]);
    git(["push", "--quiet", "origin", `HEAD:refs/heads/${branch}`]);

    const shown = (): PullRequest | undefined => {
        const { status, output } = gh(["pr", "view", branch, "--json", "number,state,url,headRefOid"]);
        return status === 0 ? (JSON.parse(output) as PullRequest) : undefined;
    };
    let last = shown();
    if (last === undefined) throw new Failure(`${branch} is pushed and has no pull request: open it (gh pr create), then run this again`);
    if (last.state !== "OPEN") throw new Failure(`${last.url} is ${last.state.toLowerCase()}: the merge queue takes an open pull request`);
    const { url, number } = last;
    try {
        await until(`${url} shows ${short(head)}, the commit that was pushed`, () => {
            last = last?.headRefOid === head ? last : (shown() ?? last);
            return last?.headRefOid === head;
        }, patience);
    } catch {
        throw new Failure(`After ${patience.seconds} seconds ${url} still shows ${short(last.headRefOid)} as its last commit, and ${short(head)} was pushed: the merge queue was not asked. Run this again: the push is done, and it asks the queue as soon as GitHub shows it`);
    }
    const asked = gh(["pr", "comment", String(number), "--body", "/trunk merge"]);
    if (asked.status !== 0) throw new Failure(`${url} shows ${short(head)}, and the comment \`/trunk merge\` could not be written: ${asked.output.trim()}`);
    return `${url} shows ${short(head)}, and the merge queue was asked for it`;
}
