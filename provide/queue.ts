// The merge queue tests a pull request, or several together, on a branch of its own: main, and one merge for each of
// them. The plan made there is of what reaches main, so it is the one that main applies. Atmos keeps it under the
// commit that the queue tested and under the tree of that commit, and on main it finds it by the tree: the last merge
// on main is that tree. When several were tested together, the merges before the last have another tree. For those
// Atmos asks for the last commit of the pull request that was merged, so the plan is kept under each of them too.
//
// The plan of all is then compared, as ever, with a plan made on main at each merge: where the two differ, because
// another pull request of the same test changes what is provided, that merge applies nothing and fails, and the
// last one applies.
import { run } from "../lib/run.ts";
import { Failure } from "../lib/task.ts";

/** How far back from the commit of the queue its clone goes: one commit for each pull request tested together, and main. */
export const DEPTH_OF_THE_QUEUE = 50;

/**
 * The last commit of each pull request that the queue tests in the branch checked out in `clone`, the first merged
 * first: what each merge brought in, from `base`, the commit of main where the queue started, to HEAD. A branch that
 * is not made of such merges, the first of them onto `base`, is refused: nothing is guessed. One thing cannot be told
 * from the commits: a `base` older than the commit of main that the branch was built from. The merges of main since
 * then are then named too, and the plan is kept under pull requests that were merged before, where nothing asks for it.
 */
export function testedTogether(clone: string, base: string): string[] {
    // It becomes an argument of git.
    if (!/^[0-9a-f]{40}$/.test(base)) throw new Failure(`Where the queue started is not a commit: "${base}"`);
    const merges = run("git", ["rev-list", "--first-parent", "--parents", "--reverse", `${base}..HEAD`], { cwd: clone, capture: true }).output.split("\n").filter(Boolean);
    if (merges.length === 0) throw new Failure(`The branch of the queue holds nothing more than main at ${base}`);
    return merges.map((line, index) => {
        const [commit, onto, broughtIn, ...more] = line.split(" ");
        if (index === 0 && onto !== base) throw new Failure(`The branch of the queue does not start at ${base}: its first merge, ${commit}, is onto ${onto}`);
        if (broughtIn === undefined || more.length > 0) throw new Failure(`${commit} is not a merge of one pull request: the queue was seen to build its branch with one for each, and nothing else`);
        return broughtIn;
    });
}

/** What Atmos is asked, to keep the plan it just made for a component under one more commit. */
export const keepUnder = (component: string, commit: string): string[] => ["terraform", "planfile", "upload", component, "--stack", "production", "--sha", commit];
