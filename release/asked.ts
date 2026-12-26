// What must hold before the platform gets a version. A release names a commit that the merge queue has verified:
// an administrator runs `mise run release:platform v1.2.3`, and this refuses it unless:
//   the commit is the one that main holds now;
//   the version is the next patch, minor or major after the newest release, and no tag has it;
//   its kind is at least what the commits since that release need: a breaking commit needs a major, a `feat` a minor;
//   a major has its migration (breaking.ts);
//   the image of a job that verify.yml names was built from the files that this commit holds.
// Everything here is decided from facts given as values: platform.ts reads them from git.
//
// What it does not prove: that the commits say the truth about themselves. It reads a commit that breaks something
// only when its first line has `!` or its footer says BREAKING CHANGE. Whether a change breaks is for the person who
// releases to know: a wider kind than the commits say is always taken.
import { notCarried } from "./breaking.ts";

export interface Asked {
    version: string;
    /** The commit that is released. */
    commit: string;
    /** The commit that main holds now, at GitHub; nothing when it is not there. */
    main: string | undefined;
    /** Every tag of the repository, by name. */
    tags: string[];
    /** The messages of the commits since the newest release, whole. */
    since: string[];
    /** `imageOf` of job-image/job-image.ts: the files that built the image that verify.yml names, and the files of this commit. */
    image: { builtFrom: string | undefined; inputs: string };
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

/** What `git ls-remote` wrote: main, the tags by name, and the commit of each tag. */
export function refsOf(lsRemote: string): Pick<Asked, "main" | "tags"> & { commits: Record<string, string> } {
    const refs = lsRemote.split("\n").flatMap((line) => {
        const [, commit, name] = /^([0-9a-f]{40})\t(\S+)$/.exec(line) ?? [];
        return commit !== undefined && name !== undefined ? [{ commit, name }] : [];
    });
    const branch = (name: string) => refs.find((each) => each.name === `refs/heads/${name}`)?.commit;
    const tags = refs.filter((each) => each.name.startsWith("refs/tags/")).map((each) => ({ ...each, name: each.name.slice("refs/tags/".length) }));
    // `<tag>^{}` is the commit of a tag with a message, written after the tag itself: the same tag, and its commit.
    return {
        main: branch("main"),
        tags: tags.filter((each) => !each.name.endsWith("^{}")).map((each) => each.name),
        commits: Object.fromEntries(tags.map((each) => [each.name.replace(/\^\{\}$/, ""), each.commit])),
    };
}

/** The words for `git` that list the messages of the commits since the newest release, each ended by a NUL. */
export function commitsSince(tags: string[], commits: Record<string, string>, commit: string): string[] {
    const last = newest(tags);
    return ["log", "--format=%B%x00", last === undefined ? commit : `${commits[last]}..${commit}`];
}

/**
 * Why this release must not go out, one line for each reason; nothing when it may.
 * `named` is `breakingReleases` of migrate/migration.ts, `fixtures` is `repositories` of migrate/fixtures.ts.
 */
export function refusals(asked: Asked, named: Record<number, string>, fixtures: Record<string, unknown>): string[] {
    return [...ofTheVersion(asked, named, fixtures), ...ofThePlace(asked), ...ofTheImage(asked)];
}

/**
 * A release carries one image of a job to every repository. Built from older files, it lacks what changed since,
 * and nothing says so: a job installs the tool that its image does not hold, each time it starts.
 */
function ofTheImage({ image: { builtFrom, inputs } }: Asked): string[] {
    const how = `Run \`mise run job-image:renew\` on main: it writes the line of the image that publish-job-image.yml published and proved for these files, and opens its pull request. Merge it (\`mise run merge\`), and ask again`;
    if (builtFrom === undefined) return [`verify.yml does not say which files the image of a job was built from: its line ends with \`# ${inputs}\` when it names the image of this commit. ${how}`];
    if (builtFrom !== inputs) return [`verify.yml names an image of a job that was built from ${builtFrom}, and the files of this commit are ${inputs}: job-image/Dockerfile or a file that it reads changed, and the digest did not. ${how}`];
    return [];
}

function ofThePlace({ commit, main }: Asked): string[] {
    if (main === undefined) return ["main is not there"];
    if (main !== commit) return [`main is at ${main}, and this is ${commit}: a release names the commit that main holds. Bring main here (git switch main, git pull) and ask again`];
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

/** The words for `gh` that make the release. For a major, what a repository must do comes first in the notes. */
export function releaseCommand(version: string, commit: string, named: Record<number, string>, last: string | undefined): string[] {
    const [major, minor, patch] = versionOf(version)!;
    const migration = minor === 0 && patch === 0 && named[major] !== undefined ? ["--notes", `What a repository that follows the platform must do: ${named[major]}\n\n    git clone --depth 1 --branch ${version} https://github.com/cocreiamo/platform.git <folder>\n    mise --no-config exec node@26 -- node <folder>/migrate/migrate.ts\n`] : [];
    return ["release", "create", version, "--target", commit, "--title", version, "--generate-notes", ...(last === undefined ? [] : ["--notes-start-tag", last]), ...migration];
}
