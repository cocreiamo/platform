import { expect, type Ask } from "../lib/github.ts";
import { Failure } from "../lib/task.ts";

/** Moves the branch forward to the commit, or creates it there. It never moves it back or aside. */
export async function advanceBranch(ask: Ask, repository: string, branch: string, commit: string): Promise<string> {
    if (branch === "main") throw new Failure("main moves by pull request, not by this workflow");
    const current = await ask("GET", `repos/${repository}/git/ref/heads/${branch}`);
    if (current.status === 404) {
        await expect(ask("POST", `repos/${repository}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit }), `Cannot create ${branch}`);
        return `${branch} created at ${commit}`;
    }
    await expect(Promise.resolve(current), `Cannot read ${branch}`);
    const { status } = await expect(ask("GET", `repos/${repository}/compare/${branch}...${commit}`), `Cannot compare ${branch}`);
    if (status === "identical" || status === "behind") return `${branch} already holds this commit`;
    if (status !== "ahead") throw new Failure(`${branch} holds commits that are not on main: nothing was moved`);
    await expect(ask("PATCH", `repos/${repository}/git/refs/heads/${branch}`, { sha: commit, force: false }), `Cannot move ${branch}`);
    return `${branch} moved to ${commit}`;
}
