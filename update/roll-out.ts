// Where a new release of the platform goes next. Renovate would propose it in every repository at once; this holds
// it back so that it goes first to one repository of each kind, the canaries, is watched there until the run on main
// ends green, and only then to the others, five at a time. A repository that is red at the release stops it.
//
// Nothing is remembered between two looks: each one reads from GitHub where every repository stands, and the same
// picture gives the same answer. So a look that is lost, or made twice, changes nothing.
//
// On 2026-12-25 a release whose image of a job lacked python3 turned 21 pull requests red at once, and one that
// skipped a job broke the apply on main wherever resources are declared: one repository of the right kind would have
// shown each. What shows only on main (the jobs that hold a credential) cannot be rehearsed before the release exists,
// because the credential brokers admit a release and nothing else. Hence canaries after it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Ask } from "../lib/github.ts";
import { jobsFor } from "../lifecycle/lifecycle.ts";

/** How many repositories take the release at once. Measured on 2026-12-25: with 29 pull requests at once a job waited 6 minutes for a runner (median), with five 1.5. */
export const AT_A_TIME = 5;
/** The merge queue verifies a pull request in minutes. One of the release that is still open after this long was refused by it, or never asked it. */
const STUCK_AFTER_HOURS = 2;
const TITLE = "A release of the platform is red here";

export interface Member {
    /** With its owner: us/example. */
    name: string;
    private: boolean;
    kind: string;
    /**
     * `behind`: main calls an older release, and no pull request proposes this one. `open`: a pull request proposes
     * it; `stuck` when that one does not merge. `pending`, `green`, `red`: main calls it, and this is its run there.
     */
    state: "behind" | "open" | "stuck" | "pending" | "green" | "red";
    /** Whether main is green as it is now. A canary that was red before the release proves nothing. */
    mainIsGreen: boolean;
    /** Where a person reads why it is red or stuck. */
    evidence?: string;
}

/**
 * The kind of a repository: what the merge of a release of the platform starts on its main, and on whose machines.
 * It is asked of the same code that lifecycle.yml asks, with the push that the merge is, so the two cannot disagree.
 * A private repository runs its jobs on our runner and a public one on GitHub's: a release can break one alone.
 */
export function kindOf(resources: string, isPrivate: boolean): string {
    const merge = { name: "push", ref: "refs/heads/main", actor: "trunk-io[bot]", headRef: "", do: "", day: "", old: "", new: "", changed: [".github/workflows/lifecycle.yml", "mise.toml"] };
    let jobs: string[];
    try {
        const { verify, ...others } = jobsFor(merge, resources);
        const started = (["provide", "publish-site", "publish-wordpress-theme", "publish-tag-manager"] as const).filter((job) => others[job]);
        jobs = [...(verify === "nothing" ? [] : [`verify ${verify}`]), ...started];
    } catch {
        jobs = ["a resources.yaml that this version does not read"];
    }
    return `${isPrivate ? "private" : "public"}: ${jobs.join(", ") || "nothing after the merge"}`;
}

export interface Suite {
    app: { slug: string };
    head_branch: string | null;
    status: string;
    conclusion: string | null;
}

/**
 * How the runs on a branch ended, from the check suites of the commit it holds: GitHub Actions makes one suite for
 * each run of a workflow. The token of this job may read the checks of a repository and not its workflow runs, and
 * the suites say the same. A run that is started again changes its suite, so a re-run that passes makes main green.
 */
export function mainOf(suites: Suite[], branch: string): "green" | "red" | "pending" {
    const runs = suites.filter((suite) => suite.app.slug === "github-actions" && suite.head_branch === branch);
    if (runs.some((run) => run.status === "completed" && !["success", "skipped", "neutral"].includes(run.conclusion ?? ""))) return "red";
    return runs.length > 0 && runs.every((run) => run.status === "completed") ? "green" : "pending";
}

export interface Stage {
    /** The repositories that take the release now. */
    next: Member[];
    /** The ones that wait: Renovate is told to leave the release alone there. */
    held: Member[];
    /** The ones that stopped the roll-out. */
    stopped: Member[];
}

/** Decides from where every repository stands. */
export function stage(members: Member[]): Stage {
    const inState = (...states: Member["state"][]) => members.filter((member) => states.includes(member.state));
    // First the ones whose main is green now, then by name.
    const behind = inState("behind").toSorted((one, other) => Number(other.mainIsGreen) - Number(one.mainIsGreen) || one.name.localeCompare(other.name, "en"));
    const onTheirWay = inState("open", "stuck", "pending");
    // With nobody behind there is no roll-out, and a red main is its repository's own matter.
    if (behind.length + inState("open", "stuck").length === 0) return { next: [], held: [], stopped: [] };
    const stopped = inState("red", "stuck");
    const kinds = [...new Set(members.map((member) => member.kind))].toSorted();
    const unproved = kinds.filter((kind) => !inState("green").some((member) => member.kind === kind));
    const canaries = unproved.filter((kind) => !onTheirWay.some((member) => member.kind === kind)).flatMap((kind) => behind.find((member) => member.kind === kind) ?? []);
    const candidates = unproved.length > 0 ? canaries : behind;
    const next = stopped.length > 0 ? [] : candidates.slice(0, Math.max(0, AT_A_TIME - onTheirWay.length));
    return { next, held: behind.filter((member) => !next.includes(member)), stopped };
}

/** The names that Renovate gives the platform, from the rule of the shared file that groups them. */
export function namesOfThePlatform(): string[] {
    const shared = JSON.parse(readFileSync(join(import.meta.dirname, "../inherited/dependency-updates.json"), "utf8")) as { packageRules: { groupName?: string; matchPackageNames: string[] }[] };
    return shared.packageRules.find((rule) => rule.groupName === "platform")!.matchPackageNames;
}

interface Listed {
    full_name: string;
    private: boolean;
    archived: boolean;
    default_branch: string;
}

/** The text of a file at a ref, or nothing when it is not there. */
async function fileOf(ask: Ask, repository: string, path: string, ref: string): Promise<string | undefined> {
    const { status, body } = await ask<{ content: string; message?: string }>("GET", `repos/${repository}/contents/${path}?ref=${ref}`);
    if (status === 404) return undefined;
    if (status >= 300) throw new Error(`${path}: GitHub answered ${status} ${body?.message ?? ""}`.trim());
    return Buffer.from(body.content, "base64").toString("utf8");
}

/** The release of the platform that a lifecycle.yml calls, or nothing when it does not call the platform. */
function calledIn(workflow: string | undefined, platform: string): string | undefined {
    const call = `uses: ${platform}/.github/workflows/lifecycle.yml@`;
    const line = (workflow ?? "").split("\n").map((each) => each.trim()).find((each) => each.startsWith(call));
    return line?.slice(call.length).split(/\s/)[0];
}

/** Where one repository stands; nothing for one that does not call the platform. */
async function memberOf(ask: Ask, { full_name: name, private: isPrivate, default_branch: main }: Listed, platform: string, latest: string, now: Date): Promise<Member | undefined> {
    const workflow = ".github/workflows/lifecycle.yml";
    const called = calledIn(await fileOf(ask, name, workflow, main), platform);
    if (called === undefined) return undefined;
    const kind = kindOf((await fileOf(ask, name, "resources.yaml", main)) ?? "", isPrivate);
    const { check_suites } = await expect<{ check_suites: Suite[] }>(ask("GET", `repos/${name}/commits/${main}/check-suites?per_page=100`), "Cannot read the checks of main");
    const run = mainOf(check_suites, main);
    const member = { name, private: isPrivate, kind, mainIsGreen: run === "green" };
    if (called === latest) return { ...member, state: run, evidence: `https://github.com/${name}/commits/${main}` };
    // Renovate names the branch after the group of the shared rules: renovate/platform, or renovate/major-platform.
    const pulls = await expect<{ number: number; head: { ref: string; sha: string } }[]>(ask("GET", `repos/${name}/pulls?state=open&per_page=100`), "Cannot list the pull requests");
    for (const { number, head } of pulls.filter((pull) => /^renovate\/(major-)?platform$/.test(pull.head.ref))) {
        if (calledIn(await fileOf(ask, name, workflow, head.sha), platform) !== latest) continue;
        // Since its last commit, not since it was opened: Renovate moves the pull request of an older release to this one.
        const { commit } = await expect<{ commit: { committer: { date: string } } }>(ask("GET", `repos/${name}/commits/${head.sha}`), "Cannot read the commit of the pull request");
        const hours = (now.getTime() - new Date(commit.committer.date).getTime()) / 3_600_000;
        return { ...member, state: hours > STUCK_AFTER_HOURS ? "stuck" : "open", evidence: `https://github.com/${name}/pull/${number}` };
    }
    return { ...member, state: "behind" };
}

/** Opens the one issue of a repository that stopped the roll-out, or brings it up to date. It is the same text at every look, so nothing is written twice. */
async function report(ask: Ask, member: Member, latest: string): Promise<void> {
    const what = member.state === "stuck" ? `The pull request that brings ${latest} of the platform has not merged for more than ${STUCK_AFTER_HOURS} hours: ${member.evidence}` : `Main calls ${latest} of the platform, and a run on its commit did not end well: ${member.evidence}`;
    const body = `${what}\n\nThe release goes to one repository of each kind first, and to the others when it is green there. While this repository is red, no other repository gets ${latest}.\n\nThe roll-out goes on by itself, at the next look, when main here is green (a run that is started again and passes counts) or when a newer release of the platform replaces this one. Close this issue then: nothing closes it for you.`;
    const issues = await expect<{ number: number; title: string; body: string | null; pull_request?: object }[]>(ask("GET", `repos/${member.name}/issues?state=open&per_page=100`), "Cannot list the issues");
    const open = issues.find((issue) => issue.pull_request === undefined && issue.title === TITLE);
    if (open === undefined) await expect(ask("POST", `repos/${member.name}/issues`, { title: TITLE, body }), "Cannot open the issue");
    else if (open.body !== body) await expect(ask("PATCH", `repos/${member.name}/issues/${open.number}`, { body }), "Cannot update the issue");
}

export interface Looked {
    /** Whether Renovate starts in this run. */
    run: boolean;
    /** What Renovate is given as RENOVATE_CONFIG: its rules come before the shared ones, which do not turn the release on again. */
    config: string;
    /** What a reader of the run is told. The log of a public repository: it names no private one. */
    lines: string[];
}

/**
 * One look: where every repository stands, which ones are next, and the rule that holds the release back in the
 * others. `everyUpdate` is the run of every week or by hand, which starts Renovate for the other dependencies
 * whatever the roll-out waits for; a look of every half hour starts it only when a repository is next.
 */
export async function look(ask: Ask, { platform, names, now, everyUpdate }: { platform: string; names: string[]; now: Date; everyUpdate: boolean }): Promise<Looked> {
    const { tag_name: latest } = await expect<{ tag_name: string }>(ask("GET", `repos/${platform}/releases/latest`), "Cannot read the latest release of the platform");
    const listed: Listed[] = [];
    for (let page = 1; ; page++) {
        const { repositories } = await expect<{ repositories: Listed[] }>(ask("GET", `installation/repositories?per_page=100&page=${page}`), "Cannot list the repositories");
        listed.push(...repositories.filter((repository) => !repository.archived));
        if (repositories.length < 100) break;
    }
    const members = (
        await Promise.all(
            listed.map((repository) =>
                memberOf(ask, repository, platform, latest, now).catch((error: Error) => {
                    throw new Error(`${repository.full_name}: ${error.message}`, { cause: error });
                }),
            ),
        )
    ).filter((member) => member !== undefined);
    const { next, held, stopped } = stage(members);
    for (const member of stopped) await report(ask, member, latest);

    const shown = (member: Member) => `${member.private ? "a private repository" : member.name} (${member.kind})`;
    const count = (...states: Member["state"][]) => members.filter((member) => states.includes(member.state)).length;
    const lines = [`${latest}: of ${members.length} repositories that call the platform, ${count("green")} are green with it, ${count("pending", "red")} have it on main and are not green, ${count("open", "stuck")} have its pull request open, ${count("behind")} wait`];
    for (const member of stopped) lines.push(`stopped by ${shown(member)}: its issue "${TITLE}" says what is red`);
    for (const member of next) lines.push(`next: ${shown(member)}`);
    const run = everyUpdate || next.length > 0;
    if (!run) lines.push("Renovate does not start: no repository is next");
    const rule = { description: `Written by update/roll-out.ts at each run: these repositories wait for their turn to take ${latest}`, matchPackageNames: names, matchRepositories: held.map((member) => member.name), enabled: false };
    return { run, config: JSON.stringify({ packageRules: held.length > 0 ? [rule] : [] }), lines };
}
