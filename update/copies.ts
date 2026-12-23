import { expect, type Ask } from "../lib/github.ts";
import { Failure } from "../lib/task.ts";

/** One `copy(name, url, ref, path)` of a copy.bara.sky. */
export interface Copy { name: string; url: string; ref: string; path: string }

const COPY = /^copy\(\s*"([^"]+)",\s*"([^"]+)",\s*"([^"]+)",\s*"([^"]+)"\s*\)\s*$/gm;
const RELEASE = /^v?\d+(?:\.\d+)*$/;
const COMMIT = /^[0-9a-f]{40}$/;

export function copies(config: string): Copy[] {
    return [...config.matchAll(COPY)].map(([, name, url, ref, path]) => ({ name: name!, url: url!, ref: ref!, path: path! }));
}

/** The config with the copy pinned at another ref. */
export function pin(config: string, copy: Copy, ref: string): string {
    return config.replace(COPY, (line, name: string) => (name === copy.name ? line.replace(`"${copy.ref}"`, `"${ref}"`) : line));
}

/** 1.10.0 comes after 1.9.2. */
export function later(a: string, b: string): boolean {
    const [x, y] = [a, b].map((each) => each.replace(/^v/, "").split(".").map(Number));
    for (let i = 0; i < Math.max(x!.length, y!.length); i++) if ((x![i] ?? 0) !== (y![i] ?? 0)) return (x![i] ?? 0) > (y![i] ?? 0);
    return false;
}

/**
 * What the copy could move to, or nothing. A copy pinned at a release moves to the latest release: a plain version,
 * not a draft and not a candidate such as v2.0.0-rc1, whether the upstream marks it as a pre-release or not. A copy
 * pinned at a commit, such as one of our repositories, moves to the last commit of its default branch.
 */
export async function newer(ask: Ask, copy: Copy): Promise<string | undefined> {
    const upstream = /^https:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?$/.exec(copy.url)?.[1];
    if (!upstream) throw new Failure(`${copy.name}: only a repository on GitHub can be followed, not ${copy.url}`);
    if (COMMIT.test(copy.ref)) {
        const { default_branch } = await expect(ask("GET", `repos/${upstream}`), `Cannot read ${upstream}`);
        const { sha } = await expect(ask("GET", `repos/${upstream}/commits/${default_branch}`), `Cannot read ${upstream}`);
        return sha === copy.ref ? undefined : sha;
    }
    if (!RELEASE.test(copy.ref)) throw new Failure(`${copy.name}: pin a release such as v1.2.3 or a whole commit, not ${copy.ref}`);
    const releases = await expect<{ tag_name: string; draft: boolean }[]>(ask("GET", `repos/${upstream}/releases?per_page=100`), `Cannot list the releases of ${upstream}`);
    const latest = releases.filter((each) => !each.draft && RELEASE.test(each.tag_name)).map((each) => each.tag_name).reduce<string | undefined>((best, each) => (best === undefined || later(each, best) ? each : best), undefined);
    return latest !== undefined && later(latest, copy.ref) ? latest : undefined;
}

/** Runs Copybara on the config for one workflow, pushing to the branch. */
export type Copier = (config: string, workflow: string, branch: string) => void;

/**
 * Proposes, in one pull request per copy, each copy of the repository that has a newer version: the branch
 * copybara/<name> pins it in copy.bara.sky and holds the copy that Copybara makes. An open one is brought up to date.
 */
export async function proposeNewCopies(ask: Ask, repository: string, copy: Copier): Promise<string[]> {
    const { default_branch: main } = await expect(ask("GET", `repos/${repository}`), "Cannot read it");
    const file = await ask<{ content: string; sha: string }>("GET", `repos/${repository}/contents/copy.bara.sky?ref=${main}`);
    if (file.status === 404) return [];
    const { content, sha: fileSha } = await expect(Promise.resolve(file), "Cannot read copy.bara.sky");
    const config = Buffer.from(content, "base64").toString("utf8");
    const results: string[] = [];
    for (const each of copies(config)) {
        const ref = await newer(ask, each);
        if (ref === undefined) {
            results.push(`${each.name}: up to date`);
            continue;
        }
        const branch = `copybara/${each.name}`;
        const title = `chore: copy ${each.name} ${ref.slice(0, COMMIT.test(ref) ? 12 : undefined)}`;
        const { sha: head } = await expect(ask("GET", `repos/${repository}/commits/${main}`), `Cannot read ${main}`);
        const moved = await ask("PATCH", `repos/${repository}/git/refs/heads/${branch}`, { sha: head, force: true });
        if (moved.status >= 300) await expect(ask("POST", `repos/${repository}/git/refs`, { ref: `refs/heads/${branch}`, sha: head }), `Cannot write the branch ${branch}`);
        const pinned = pin(config, each, ref);
        await expect(ask("PUT", `repos/${repository}/contents/copy.bara.sky`, {
            message: `chore: pin ${each.name} at ${ref}`,
            content: Buffer.from(pinned).toString("base64"),
            sha: fileSha,
            branch,
        }), "Cannot pin it in copy.bara.sky");
        copy(pinned, each.name, branch);
        const owner = repository.split("/")[0];
        const open = await expect<{ number: number; html_url: string }[]>(ask("GET", `repos/${repository}/pulls?state=open&head=${owner}:${branch}`), "Cannot list the pull requests");
        if (open.length > 0) {
            await expect(ask("PATCH", `repos/${repository}/pulls/${open[0]!.number}`, { title }), "Cannot retitle the pull request");
            results.push(`${each.name}: ${open[0]!.html_url} now holds ${ref}`);
            continue;
        }
        const { html_url } = await expect(ask("POST", `repos/${repository}/pulls`, {
            title,
            head: branch,
            base: main,
            body: `${each.url} has ${ref}; ${each.path} holds ${each.ref}. Read what changed, then merge with a merge commit.`,
        }), "Cannot open the pull request");
        results.push(`${each.name}: ${html_url}`);
    }
    return results;
}
