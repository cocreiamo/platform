// What must hold before the platform gets a version tag. A release is asked of platform-release.yml with a version
// and its notes, and this refuses it, before anybody is asked to approve, unless:
//   it is asked on main, and the commit is the one that main and main-green both hold: tested, and nothing newer;
//   the version is the next patch, minor or major after the newest release, and no tag has it;
//   its kind is at least what the commits since that release need: a breaking commit needs a major, a `feat` a minor;
//   a major has its migration (breaking.ts);
//   the notes say something;
//   the environment `release`, which holds the tag back until an administrator approves, is there and guarded.
// Everything here is decided from facts given as values: ask.ts reads them from git and from GitHub.
//
// What it does not prove: that the commits say the truth about themselves, or that the notes do. It reads a commit
// that breaks something only when its first line has `!` or its footer says BREAKING CHANGE.
import { notCarried } from "./breaking.ts";
import { Failure } from "../lib/task.ts";

/** The environment of GitHub that the job of the tag waits in. */
export const ENVIRONMENT = "release";
const DECLARED = 'cocreiamo/organization declares it (README, "Working here")';

export interface Environment {
    /** How many people or teams are asked to approve a job that enters. */
    reviewers: number;
    /** The patterns that may enter, a tag pattern as `tag <pattern>`; nothing when every branch may, or when another list decides. */
    branches: string[] | undefined;
}

export interface Asked {
    version: string;
    notes: string;
    /** Where the workflow was started, and the commit it started at. */
    ref: string;
    commit: string;
    /** The commits that the two branches hold now; nothing for a branch that is not there. */
    main: string | undefined;
    mainGreen: string | undefined;
    /** Every tag of the repository, by name. */
    tags: string[];
    /** The messages of the commits since the newest release, whole. */
    since: string[];
    /** The environment `release`; nothing when the repository has none. */
    environment: Environment | undefined;
}

type Version = [major: number, minor: number, patch: number];
type Kind = "patch" | "minor" | "major";
const KINDS: Kind[] = ["patch", "minor", "major"];

/** The three numbers of `v1.2.3`; nothing for any other text, a pre-release included. */
export function versionOf(text: string): Version | undefined {
    const found = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(text);
    return found === null ? undefined : [Number(found[1]), Number(found[2]), Number(found[3])];
}

const written = ([major, minor, patch]: Version) => `v${major}.${minor}.${patch}`;

/** The newest release among the tags: the greatest version. */
export function newest(tags: string[]): string | undefined {
    const [last] = tags.flatMap((tag) => { const version = versionOf(tag); return version === undefined ? [] : [version]; }).sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
    return last === undefined ? undefined : written(last);
}

/** The kind of release that these commits need, and the first line of the commit that asks for it. */
export function kindNeeded(messages: string[]): { kind: Kind; because?: string } {
    let needed: { kind: Kind; because?: string } = { kind: "patch" };
    for (const message of messages) {
        const first = message.split("\n", 1)[0]!.trim();
        const [, type, breaks] = /^(\w+)(?:\([^)]*\))?(!)?: /.exec(first) ?? [];
        if (breaks !== undefined || /^BREAKING[ -]CHANGE: /m.test(message)) return { kind: "major", because: first };
        if (type === "feat" && needed.kind === "patch") needed = { kind: "minor", because: first };
    }
    return needed;
}

/** What `git ls-remote` wrote: the two branches, the tags by name, and the commit of each tag. */
export function refsOf(lsRemote: string): Pick<Asked, "main" | "mainGreen" | "tags"> & { commits: Record<string, string> } {
    const refs = lsRemote.split("\n").flatMap((line) => {
        const [, commit, name] = /^([0-9a-f]{40})\t(\S+)$/.exec(line) ?? [];
        return commit !== undefined && name !== undefined ? [{ commit, name }] : [];
    });
    const branch = (name: string) => refs.find((each) => each.name === `refs/heads/${name}`)?.commit;
    const tags = refs.filter((each) => each.name.startsWith("refs/tags/")).map((each) => ({ ...each, name: each.name.slice("refs/tags/".length) }));
    // `<tag>^{}` is the commit of a tag with a message, written after the tag itself: the same tag, and its commit.
    return {
        main: branch("main"),
        mainGreen: branch("main-green"),
        tags: tags.filter((each) => !each.name.endsWith("^{}")).map((each) => each.name),
        commits: Object.fromEntries(tags.map((each) => [each.name.replace(/\^\{\}$/, ""), each.commit])),
    };
}

/** The words for `git` that list the messages of the commits since the newest release, each ended by a NUL. */
export function commitsSince(tags: string[], commits: Record<string, string>, commit: string): string[] {
    const last = newest(tags);
    return ["log", "--format=%B%x00", last === undefined ? commit : `${commits[last]}..${commit}`];
}

type Answer = [status: number, body: any];

/**
 * The environment, from `GET environments/release` and `GET environments/release/deployment-branch-policies`.
 * Nothing when the repository has none. Any other answer than "it is" or "it is not" stops the command.
 */
export function environmentOf([status, body]: Answer, [policiesStatus, policies]: Answer): Environment | undefined {
    if (status === 404) return undefined;
    if (status !== 200) throw new Failure(`Cannot read the environment \`${ENVIRONMENT}\`: GitHub answered ${status} ${body?.message ?? ""}`.trim());
    const reviewers = ((body.protection_rules ?? []) as { type: string; reviewers?: unknown[] }[]).filter((rule) => rule.type === "required_reviewers").flatMap((rule) => rule.reviewers ?? []).length;
    if (body.deployment_branch_policy?.custom_branch_policies !== true) return { reviewers, branches: undefined };
    if (policiesStatus !== 200) throw new Failure(`Cannot read which branches the environment \`${ENVIRONMENT}\` lets in: GitHub answered ${policiesStatus} ${policies?.message ?? ""}`.trim());
    return { reviewers, branches: ((policies.branch_policies ?? []) as { name: string; type?: string }[]).map((each) => (each.type === "tag" ? `tag ${each.name}` : each.name)) };
}

/**
 * Why this release must not go out, one line for each reason; nothing when it may.
 * `named` is `breakingReleases` of migrate/migration.ts, `fixtures` is `repositories` of migrate/fixtures.ts.
 */
export function refusals(asked: Asked, named: Record<number, string>, fixtures: Record<string, unknown>): string[] {
    const noNotes = asked.notes.trim() === "" ? ["The notes are empty: say what a repository that follows the platform must do, or that it has nothing to do"] : [];
    return [...ofTheVersion(asked, named, fixtures), ...noNotes, ...ofThePlace(asked), ...ofTheEnvironment(asked.environment)];
}

function ofThePlace({ ref, commit, main, mainGreen }: Asked): string[] {
    if (ref !== "refs/heads/main") return [`A release is asked on main, and this run is on ${ref}: start the workflow again on the branch main`];
    if (main === undefined) return ["main is not there"];
    if (main !== commit) return [`main is at ${main} now, and this run started at ${commit}: ask again, for the commit that main holds`];
    if (mainGreen === undefined) return ["main-green is not there: no commit of main is known to have passed every test"];
    if (mainGreen !== main) return [`main is at ${main} and main-green at ${mainGreen}: this commit has not passed every test yet. Wait for platform-ci on main, then ask again`];
    return [];
}

function ofTheEnvironment(environment: Environment | undefined): string[] {
    if (environment === undefined) return [`The environment \`${ENVIRONMENT}\` of this repository is not there, so nobody would be asked before the tag. ${DECLARED}, with an administrator to approve and \`main\` as the only branch`];
    if (environment.reviewers === 0) return [`The environment \`${ENVIRONMENT}\` asks nobody to approve, so the tag would be made at once. ${DECLARED}, with an administrator to approve`];
    const { branches } = environment;
    if (branches === undefined || branches.length !== 1 || branches[0] !== "main") return [`The environment \`${ENVIRONMENT}\` lets ${branches === undefined ? "every branch" : branches.map((each) => `\`${each}\``).join(", ")} in: only \`main\` may. ${DECLARED}`];
    return [];
}

function ofTheVersion({ version, tags, since }: Asked, named: Record<number, string>, fixtures: Record<string, unknown>): string[] {
    const wanted = versionOf(version);
    if (wanted === undefined) return [`\`${version.replace(/\s+/g, " ")}\` is not a version such as v1.2.3`];
    const last = newest(tags);
    const [major, minor, patch] = versionOf(last ?? "v0.0.0")!;
    const next: Record<Kind, string> = { patch: written([major, minor, patch + 1]), minor: written([major, minor + 1, 0]), major: written([major + 1, 0, 0]) };
    const after = `After ${last ?? "no release"} comes ${next.patch}, ${next.minor} or ${next.major}`;
    if (tags.includes(version)) return [`${version} exists already, and a version is never made twice. ${after}`];
    const kind = KINDS.find((each) => next[each] === version);
    if (kind === undefined) return [`${version} does not follow ${last ?? "anything"}, the newest release. ${after}`];
    if (since.length === 0) return [`No commit since ${last ?? "the first one"}: there is nothing to release`];
    const needed = kindNeeded(since);
    if (KINDS.indexOf(kind) < KINDS.indexOf(needed.kind)) {
        const why = needed.kind === "major" ? "breaks what a repository relies on" : "adds something";
        return [`${version} is a ${kind}, and a commit since ${last ?? "the first one"} ${why} (\`${needed.because}\`): ask for ${next[needed.kind]}`];
    }
    const missing = notCarried(version, named, fixtures);
    return missing === undefined ? [] : [`${missing}. Merge what is missing, then ask again`];
}
