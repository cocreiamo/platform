// Where Renovate goes at each look, and where a new release of the platform goes next. Renovate would open every
// update in every repository at once; this lets it into a few repositories at a time, so that no more than five are
// on their way together, and holds a release back so that it goes first to one repository of each kind, the
// canaries, is watched there until the run on main ends green, and only then to the others. A repository that is red
// at the release stops it.
//
// Nothing is remembered between two looks: each one reads from GitHub where every repository stands, and the same
// picture at the same hour gives the same answer. So a look that is lost, or made twice, changes nothing.
//
// On 2026-12-25 a release whose image of a job lacked python3 turned 21 pull requests red at once, and one that
// skipped a job broke the apply on main wherever resources are declared: one repository of the right kind would have
// shown each. What shows only on main (the jobs that hold a credential) cannot be rehearsed before the release exists,
// because the credential brokers admit a release and nothing else. Hence canaries after it.
//
// The same evening the release went by stages and the other updates did not: a run by hand let Renovate into all 31
// repositories, it opened about 30 pull requests, and 26 runs waited for 4 machines, 20 to 30 minutes each. Hence one
// limit for everything that Renovate opens.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Ask } from "./github.ts";
import { jobsFor } from "../lifecycle/lifecycle.ts";

/** How many repositories are on their way at once. Measured on 2026-12-25: with 29 pull requests at once a job waited 6 minutes for a runner (median), with five 1.5. */
export const AT_A_TIME = 5;
/** update-dependencies.yml looks every half hour. */
const MINUTES_BETWEEN_LOOKS = 30;
/** Renovate asks the queue in the minute it opens a pull request. One that the queue does not hold after this long never asked it, or was never taken. */
const NOT_TAKEN_AFTER_HOURS = 2;
/**
 * A pull request that the queue holds is waiting, not stuck: 49 minutes were seen on 2026-12-25, with 23 pull
 * requests at once. The queue gives a lost run two hours and then removes the pull request, which it says; one that
 * it still holds after three times that is told to a person.
 */
const HELD_TOO_LONG_AFTER_HOURS = 6;
/**
 * How many looks a repository may be next with no sign of the release anywhere, or keep a cancelled run, before a
 * person is told. Nothing remembers the looks, so they are counted as time, half an hour each: a repository that
 * becomes next only after that time, because no look ran or every place was taken, is told at its first look.
 */
const LOOKS_WITH_NO_SIGN = 4;
const TITLE = "A release of the platform is red here";
/** The App of the merge queue, as it signs its comments. */
const QUEUE = "trunk-io[bot]";

export interface Member {
    /** With its owner: us/example. */
    name: string;
    private: boolean;
    kind: string;
    /**
     * `behind`: main calls an older release, and no pull request proposes this one. `open`: a pull request proposes
     * it; `stuck` when that one does not merge. `pending`, `green`, `red`: main calls it, and this is its run there;
     * `unknown` when that run was cancelled, which proves nothing either way.
     */
    state: "behind" | "open" | "stuck" | "pending" | "unknown" | "green" | "red";
    /** Whether main is green as it is now. A canary that was red before the release proves nothing. */
    mainIsGreen: boolean;
    /** Where a person reads why it is red, stuck or unknown. */
    evidence?: string;
    /** Why its pull request does not merge, when it is `stuck`. */
    why?: string;
    /** When the release was last seen to move here: the last commit of its pull request, or the end of its run on main. */
    sign?: string;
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
    updated_at?: string;
}

/**
 * How the runs on a branch ended, from the check suites of the commit it holds: GitHub Actions makes one suite for
 * each run of a workflow. The token of this job may read the checks of a repository and not its workflow runs, and
 * the suites say the same. A run that is started again changes its suite, so a re-run that passes makes main green.
 *
 * A run that was cancelled is `unknown`: a person stopped it, a newer run took its place or its time ran out, and
 * none of these says that the release is wrong, or that it is right.
 */
export function mainOf(suites: Suite[], branch: string): "green" | "red" | "pending" | "unknown" {
    const runs = suites.filter((suite) => suite.app.slug === "github-actions" && suite.head_branch === branch);
    const ended = (run: Suite, ...as: string[]) => run.status === "completed" && as.includes(run.conclusion ?? "");
    if (runs.some((run) => run.status === "completed" && !ended(run, "success", "skipped", "neutral", "cancelled"))) return "red";
    if (runs.length === 0 || runs.some((run) => run.status !== "completed")) return "pending";
    return runs.some((run) => ended(run, "cancelled")) ? "unknown" : "green";
}

export interface Comment {
    user: { login: string };
    body: string;
    updated_at: string;
}

/**
 * Whether a pull request is on its way to main or stuck, from what the merge queue last wrote on it and from the
 * age of its last commit. The queue keeps one comment on a pull request and rewrites it. Seen on 2026-12-25:
 *   `<!-- Trunk Merge -->` and how to ask, when nobody asked it yet;
 *   `⏳ Waiting to start tests on this pull request`, `🧪 Running tests on this pull request`, while it holds it;
 *   `❌ This pull request was removed from the merge queue because it failed tests`, `🚫 … because it was cancelled by …`.
 * Only two of these are read: the comment that nobody answered, and "removed from the merge queue". Any other
 * comment of the queue means that it holds the pull request.
 */
export function queued(comments: Comment[], committed: string, now: Date): { stuck: false } | { stuck: true; why: string } {
    const said = comments.filter((comment) => comment.user.login === QUEUE).toSorted((one, other) => one.updated_at.localeCompare(other.updated_at)).at(-1)?.body ?? "";
    const hours = (now.getTime() - new Date(committed).getTime()) / 3_600_000;
    if (said.includes("removed from the merge queue")) return { stuck: true, why: "the merge queue removed it" };
    if (said !== "" && !said.startsWith("<!-- Trunk Merge -->")) return hours > HELD_TOO_LONG_AFTER_HOURS ? { stuck: true, why: `the merge queue has held it for more than ${HELD_TOO_LONG_AFTER_HOURS} hours` } : { stuck: false };
    return hours > NOT_TAKEN_AFTER_HOURS ? { stuck: true, why: `the merge queue has not taken it in more than ${NOT_TAKEN_AFTER_HOURS} hours: nobody asked it, or it did not hear` } : { stuck: false };
}

export interface Stage {
    /** The repositories that take the release now. */
    next: Member[];
    /** The ones that wait: Renovate is told to leave the release alone there. */
    held: Member[];
    /** The ones that stopped the roll-out. */
    stopped: Member[];
}

/** The states in which the release takes one of the places: it is on its way in that repository, or it stopped there. */
const TAKES_A_PLACE: Member["state"][] = ["open", "stuck", "pending", "unknown"];

/** Decides from where every repository stands. `taken` is how many places other updates hold, in repositories that the release is not on its way in. */
export function stage(members: Member[], taken = 0): Stage {
    const inState = (...states: Member["state"][]) => members.filter((member) => states.includes(member.state));
    // First the ones whose main is green now, then by name.
    const behind = inState("behind").toSorted((one, other) => Number(other.mainIsGreen) - Number(one.mainIsGreen) || one.name.localeCompare(other.name, "en"));
    const onTheirWay = inState(...TAKES_A_PLACE);
    // With nobody behind there is no roll-out, and a red main is its repository's own matter.
    if (behind.length + inState("open", "stuck").length === 0) return { next: [], held: [], stopped: [] };
    const stopped = inState("red", "stuck");
    const kinds = [...new Set(members.map((member) => member.kind))].toSorted();
    const unproved = kinds.filter((kind) => !inState("green").some((member) => member.kind === kind));
    const canaries = unproved.filter((kind) => !onTheirWay.some((member) => member.kind === kind)).flatMap((kind) => behind.find((member) => member.kind === kind) ?? []);
    const candidates = unproved.length > 0 ? canaries : behind;
    const next = stopped.length > 0 ? [] : candidates.slice(0, Math.max(0, AT_A_TIME - onTheirWay.length - taken));
    return { next, held: behind.filter((member) => !next.includes(member)), stopped };
}

/**
 * The repositories that Renovate visits for their other updates at this look: as many as there are places, of those
 * that are `free`, in the order of their names from where this look starts. The names are taken five by five, one
 * five at each look; when the looks have gone through all of them they start again one name further, so that with a
 * single place at every look each repository is still the first of some look. `look` is the number of the half
 * hour: nothing is remembered, and two looks in the same half hour start at the same name.
 */
export function turn(names: string[], free: (name: string) => boolean, places: number, look: number): string[] {
    const sorted = names.toSorted((one, other) => one.localeCompare(other, "en"));
    if (sorted.length === 0) return [];
    const fives = Math.ceil(sorted.length / AT_A_TIME);
    const start = ((look % fives) * AT_A_TIME + Math.floor(look / fives)) % sorted.length;
    return [...sorted.slice(start), ...sorted.slice(0, start)].filter(free).slice(0, Math.max(0, places));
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
    fork: boolean;
    default_branch: string;
}

/** Where one repository stands. */
interface Standing {
    name: string;
    /** Something that Renovate opened is on its way here: a pull request of its that is not stuck, or a run on main that has not ended. */
    busy: boolean;
    /** How it stands with the release; nothing for a repository that does not call the platform. */
    member?: Member;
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

async function standingOf(ask: Ask, { full_name: name, private: isPrivate, default_branch: main }: Listed, platform: string, latest: string, now: Date): Promise<Standing> {
    const workflow = ".github/workflows/lifecycle.yml";
    const { check_suites } = await expect<{ check_suites: Suite[] }>(ask("GET", `repos/${name}/commits/${main}/check-suites?per_page=100`), "Cannot read the checks of main");
    const onMain = check_suites.filter((suite) => suite.app.slug === "github-actions" && suite.head_branch === main);
    // Every pull request of Renovate, whose branches all start the same way: renovate/platform, renovate/major-platform, renovate/typescript-6.x.
    const pulls = (await expect<{ number: number; head: { ref: string; sha: string } }[]>(ask("GET", `repos/${name}/pulls?state=open&per_page=100`), "Cannot list the pull requests")).filter((pull) => pull.head.ref.startsWith("renovate/"));
    const opened = [];
    for (const { number, head } of pulls) {
        const comments = await expect<Comment[]>(ask("GET", `repos/${name}/issues/${number}/comments?per_page=100`), "Cannot read the comments of the pull request");
        // Since its last commit, not since it was opened: Renovate moves the pull request of an older release to this one.
        const { commit } = await expect<{ commit: { committer: { date: string } } }>(ask("GET", `repos/${name}/commits/${head.sha}`), "Cannot read the commit of the pull request");
        opened.push({ number, head, committed: commit.committer.date, ...queued(comments, commit.committer.date, now) });
    }
    const busy = opened.some((pull) => !pull.stuck) || onMain.some((run) => run.status !== "completed");
    const called = calledIn(await fileOf(ask, name, workflow, main), platform);
    if (called === undefined) return { name, busy };
    const kind = kindOf((await fileOf(ask, name, "resources.yaml", main)) ?? "", isPrivate);
    const run = mainOf(check_suites, main);
    const member = { name, private: isPrivate, kind, mainIsGreen: run === "green" };
    const sign = onMain.flatMap((suite) => suite.updated_at ?? []).toSorted().at(-1);
    if (called === latest) return { name, busy, member: { ...member, state: run, evidence: `https://github.com/${name}/commits/${main}`, ...(sign === undefined ? {} : { sign }) } };
    for (const pull of opened.filter(({ head }) => /^renovate\/(major-)?platform$/.test(head.ref))) {
        if (calledIn(await fileOf(ask, name, workflow, pull.head.sha), platform) !== latest) continue;
        const evidence = `https://github.com/${name}/pull/${pull.number}`;
        return { name, busy, member: { ...member, evidence, sign: pull.committed, ...(pull.stuck ? { state: "stuck", why: pull.why } : { state: "open" }) } };
    }
    return { name, busy, member: { ...member, state: "behind" } };
}

const hoursSince = (when: string, now: Date) => (now.getTime() - new Date(when).getTime()) / 3_600_000;
const NO_SIGN_HOURS = (LOOKS_WITH_NO_SIGN * MINUTES_BETWEEN_LOOKS) / 60;

/**
 * What a person is told in the issue of a repository, or nothing when there is nothing to tell. `quietSince` is the
 * last sign of the release in any repository, when it is older than the looks allow; nothing otherwise.
 */
function told(member: Member, isNext: boolean, latest: string, platform: string, quietSince: string | undefined, now: Date): string | undefined {
    const stops = `The release goes to one repository of each kind first, and to the others when it is green there. While this repository is red, no other repository gets ${latest}.\n\nThe roll-out goes on by itself, at the next look, when main here is green (a run that is started again and passes counts) or when a newer release of the platform replaces this one. Close this issue then: nothing closes it for you.`;
    if (member.state === "red") return `Main calls ${latest} of the platform, and a run on its commit did not end well: ${member.evidence}\n\n${stops}`;
    if (member.state === "stuck") return `The pull request that brings ${latest} of the platform does not merge: ${member.why}. ${member.evidence}\n\n${stops}`;
    if (member.state === "unknown" && member.sign !== undefined && hoursSince(member.sign, now) > NO_SIGN_HOURS) {
        return `Main calls ${latest} of the platform, and a run on its commit was cancelled more than ${NO_SIGN_HOURS} hours ago: ${member.evidence}\n\nA cancelled run says neither that the release is right here nor that it is wrong, so this repository stops no other, and proves nothing for its kind. Start the run again: when it ends, the roll-out reads it at the next look. Close this issue then: nothing closes it for you.`;
    }
    if (isNext && quietSince !== undefined) {
        return `No pull request brings ${latest} of the platform here. Renovate is told to open it at every look, and the last sign of ${latest} anywhere was at ${quietSince}, more than ${LOOKS_WITH_NO_SIGN} looks ago.\n\nNothing else waits on a person: the look goes on telling Renovate. Read the last runs of "Update dependencies" in ${platform}: either no look ran, or Renovate says there why it opens nothing here. Close this issue when the pull request is open: nothing closes it for you.`;
    }
    return undefined;
}

/** Opens the one issue of a repository, or brings it up to date. It is the same text at every look, so nothing is written twice. */
async function report(ask: Ask, name: string, body: string): Promise<void> {
    const issues = await expect<{ number: number; title: string; body: string | null; pull_request?: object }[]>(ask("GET", `repos/${name}/issues?state=open&per_page=100`), "Cannot list the issues");
    const open = issues.find((issue) => issue.pull_request === undefined && issue.title === TITLE);
    if (open === undefined) await expect(ask("POST", `repos/${name}/issues`, { title: TITLE, body }), "Cannot open the issue");
    else if (open.body !== body) await expect(ask("PATCH", `repos/${name}/issues/${open.number}`, { body }), "Cannot update the issue");
}

export interface Looked {
    /** Whether Renovate starts in this run. */
    run: boolean;
    /**
     * What Renovate is given as RENOVATE_CONFIG: the repositories it visits at this look, as the filter of the ones
     * it discovers, and the rule that holds the release back in those of them whose turn has not come. Its rules come
     * before the shared ones, which do not turn the release on again.
     */
    config: string;
    /** What a reader of the run is told. The log of a public repository: it names no private one. */
    lines: string[];
}

/**
 * One look: where every repository stands, which ones Renovate visits, and the rule that holds the release back.
 * Renovate starts only when there is a repository to visit.
 */
export async function look(ask: Ask, { platform, names, now }: { platform: string; names: string[]; now: Date }): Promise<Looked> {
    const { tag_name: latest, published_at: published } = await expect<{ tag_name: string; published_at: string }>(ask("GET", `repos/${platform}/releases/latest`), "Cannot read the latest release of the platform");
    const listed: Listed[] = [];
    for (let page = 1; ; page++) {
        const { repositories } = await expect<{ repositories: Listed[] }>(ask("GET", `installation/repositories?per_page=100&page=${page}`), "Cannot list the repositories");
        // Renovate leaves a fork alone when it discovers the repositories itself, so a fork gets no place.
        listed.push(...repositories.filter((repository) => !repository.archived && !repository.fork));
        if (repositories.length < 100) break;
    }
    const standings = await Promise.all(
        listed.map((repository) =>
            standingOf(ask, repository, platform, latest, now).catch((error: Error) => {
                throw new Error(`${repository.full_name}: ${error.message}`, { cause: error });
            }),
        ),
    );
    const members = standings.flatMap((standing) => standing.member ?? []);
    const withTheRelease = members.filter((member) => TAKES_A_PLACE.includes(member.state)).map((member) => member.name);
    const withOtherUpdates = standings.filter((standing) => standing.busy && !withTheRelease.includes(standing.name)).map((standing) => standing.name);
    const { next, held, stopped } = stage(members, withOtherUpdates.length);
    const forTheRelease = next.map((member) => member.name);
    const places = AT_A_TIME - withTheRelease.length - withOtherUpdates.length - forTheRelease.length;
    const taken = [...withTheRelease, ...withOtherUpdates, ...forTheRelease];
    const forOtherUpdates = turn(standings.map((standing) => standing.name), (name) => !taken.includes(name), places, Math.floor(now.getTime() / (MINUTES_BETWEEN_LOOKS * 60_000)));
    const visited = [...forTheRelease, ...forOtherUpdates];

    const lastSign = [published, ...members.flatMap((member) => member.sign ?? [])].toSorted().at(-1) ?? published;
    const quietSince = hoursSince(lastSign, now) > NO_SIGN_HOURS ? lastSign : undefined;
    const tellings = members.flatMap((member) => {
        const body = told(member, next.includes(member), latest, platform, quietSince, now);
        return body === undefined ? [] : [{ member, body }];
    });
    for (const { member, body } of tellings) await report(ask, member.name, body);

    const shown = (member: Member) => `${member.private ? "a private repository" : member.name} (${member.kind})`;
    const count = (...states: Member["state"][]) => members.filter((member) => states.includes(member.state)).length;
    const lines = [`${latest}: of ${members.length} repositories that call the platform, ${count("green")} are green with it, ${count("pending", "red", "unknown")} have it on main and are not green, ${count("open", "stuck")} have its pull request open, ${count("behind")} wait`];
    for (const member of stopped) lines.push(`stopped by ${shown(member)}: its issue "${TITLE}" says what is red`);
    for (const { member } of tellings.filter(({ member }) => !stopped.includes(member))) lines.push(`${shown(member)} ${member.state === "unknown" ? "has a cancelled run on main, which proves nothing" : "is next and gets no pull request"}: its issue "${TITLE}" says so`);
    for (const member of next) lines.push(`next: ${shown(member)}`);
    lines.push(`of ${standings.length} repositories, ${withTheRelease.length + withOtherUpdates.length} have something of Renovate on its way; no more than ${AT_A_TIME} at once`);
    lines.push(visited.length > 0 ? `Renovate visits ${visited.length}: ${forTheRelease.length} for the release, ${forOtherUpdates.length} for their other updates` : "Renovate does not start: no repository has its turn");
    const waiting = held.map((member) => member.name).filter((name) => visited.includes(name));
    const rule = { description: `Written by update/roll-out.ts at each run: these repositories wait for their turn to take ${latest}`, matchPackageNames: names, matchRepositories: waiting, enabled: false };
    return { run: visited.length > 0, config: JSON.stringify({ autodiscoverFilter: visited, packageRules: waiting.length > 0 ? [rule] : [] }), lines };
}
