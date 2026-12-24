// A breaking release of the platform carries its migration. Every repository that follows the platform must move
// across such a release, and without the command each one is moved by a script that somebody writes that day.
// So the first release of a major, `vN.0.0`, is refused unless migrate/ names it: a line that says what the command
// does for it, and the repository of the release before, which the tests of the migration move.
//
// It proves that somebody wrote the line and the fixture, and that the tests moved the fixture. It does not prove
// that the line is true. It does not see a major whose first release is not `.0.0`.
// The workflow that makes a release asks this before the tag (asked.ts), when a merge still corrects it. A tag
// pushed from a computer is asked after: a tag cannot be taken back, so a refusal then leaves a tag with no release,
// and the next one, `vN.0.1`, carries what was missing.

/** The major that a tag opens: 9 for `v9.0.0` and for a pre-release of it; nothing for any other tag. */
export function majorOpenedBy(tag: string): number | undefined {
    const major = Number(/^v(\d+)\.0\.0(?:-[0-9A-Za-z.-]+)?$/.exec(tag)?.[1] ?? 0);
    // v0.0.0 opens nothing: it is how a dry run names its files.
    return major > 0 ? major : undefined;
}

/**
 * What the migration lacks for the release of this tag, as one sentence without its full stop; nothing when it lacks
 * nothing. `named` is `breakingReleases` of migrate/migration.ts, `fixtures` is `repositories` of migrate/fixtures.ts.
 */
export function notCarried(tag: string, named: Record<number, string>, fixtures: Record<string, unknown>): string | undefined {
    const major = majorOpenedBy(tag);
    if (major === undefined) return undefined;
    const before = `v${major - 1}`;
    const missing = [
        ...((named[major] ?? "").trim() === "" ? [`\`breakingReleases\` of migrate/migration.ts has no line for ${major}: write \`${major}: "<what the command does for this release, or why nothing>",\``] : []),
        ...(fixtures[before] === undefined ? [`\`repositories\` of migrate/fixtures.ts has no \`${before}\`: add a repository as ${before} left it, which the tests of the migration then move`] : []),
    ];
    if (missing.length === 0) return undefined;
    return `${tag} is a breaking release, and the migration does not carry it. ${missing.join(". ")}`;
}

/** Why the release of this tag, which exists, must not go out, in one line; nothing when it may. */
export function notMigrated(tag: string, named: Record<number, string>, fixtures: Record<string, unknown>): string | undefined {
    const missing = notCarried(tag, named, fixtures);
    return missing === undefined ? undefined : `${missing}. The tag stays and gets no release: release v${majorOpenedBy(tag)}.0.1 with what is missing.`;
}
