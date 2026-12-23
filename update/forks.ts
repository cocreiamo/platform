import { expect, type Ask } from "../lib/github.ts";

const BRANCH = "update-from-upstream";

interface Repository { full_name: string; fork: boolean; archived: boolean }

/** The forks the token reaches, page after page. */
export async function forks(ask: Ask): Promise<string[]> {
    const found: string[] = [];
    for (let page = 1; ; page++) {
        const { repositories } = await expect<{ repositories: Repository[] }>(ask("GET", `installation/repositories?per_page=100&page=${page}`), "Cannot list the repositories");
        found.push(...repositories.filter((each) => each.fork && !each.archived).map((each) => each.full_name));
        if (repositories.length < 100) return found;
    }
}

/** Opens the pull request that brings a fork up to its upstream, or moves the open one forward. */
export async function proposeUpdate(ask: Ask, fork: string): Promise<string> {
    const { default_branch: ours, parent } = await expect(ask("GET", `repos/${fork}`), "Cannot read it");
    const [owner] = fork.split("/");
    const [upstreamOwner] = parent.full_name.split("/");
    const { ahead_by: behind } = await expect(ask("GET", `repos/${fork}/compare/${ours}...${upstreamOwner}:${parent.default_branch}`), `Cannot compare with ${parent.full_name}`);
    if (behind === 0) return "up to date";
    const { sha } = await expect(ask("GET", `repos/${parent.full_name}/commits/${parent.default_branch}`), `Cannot read ${parent.full_name}`);
    // A fork shares its objects with the upstream, so the branch needs no clone.
    const moved = await ask("PATCH", `repos/${fork}/git/refs/heads/${BRANCH}`, { sha, force: true });
    if (moved.status >= 300) await expect(ask("POST", `repos/${fork}/git/refs`, { ref: `refs/heads/${BRANCH}`, sha }), `Cannot write the branch ${BRANCH}`);
    const open = await expect<unknown[]>(ask("GET", `repos/${fork}/pulls?state=open&head=${owner}:${BRANCH}`), "Cannot list the pull requests");
    if (open.length > 0) return `the open pull request now holds ${behind} commits`;
    const { html_url } = await expect(ask("POST", `repos/${fork}/pulls`, {
        title: `Update from ${parent.full_name}`,
        head: BRANCH,
        base: ours,
        body: `${behind} commits of ${parent.full_name} are not here yet. Merge with a merge commit.`,
    }), "Cannot open the pull request");
    return html_url;
}
