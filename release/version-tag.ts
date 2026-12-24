// Creates the version tag of a release that was asked and approved, as the last act of platform-release.yml. The
// tag carries the notes as its message, and who asked as its author. The release then follows by itself: the push
// of the tag starts release.yml, as it does for a tag pushed from a computer.
//
// The job that runs this waited for an approval, perhaps for hours. So the two things that can have changed
// meanwhile are asked again here, of GitHub, with the credential that writes: main and main-green still hold the
// commit, and no tag has the version. What asked.ts refused before is not asked again.
import { versionOf } from "./asked.ts";
import { expect, type Ask } from "../lib/github.ts";
import { Failure } from "../lib/task.ts";

/** The name that the job gives the credential broker, which answers with a token that may create the tag. */
export const IDENTITY = "release";

export interface Wanted {
    repository: string;
    version: string;
    commit: string;
    notes: string;
    /** Who asked for the release, as git names the author of a tag. */
    tagger: { name: string; email: string; date: string };
}

/**
 * The token of the broker. The step that asks for it may fail without ending the job, so that this says why in one
 * line: until cocreiamo/organization declares the identity, the broker refuses and the token is empty.
 */
export function tokenGiven(token: string | undefined): string {
    if ((token ?? "") === "") throw new Failure(`The credential broker gave no token for the identity \`${IDENTITY}\`: the step before says why. cocreiamo/organization declares who gets it (README, "Working here"). Nothing was released`);
    return token!;
}

export async function createTag(ask: Ask, { repository, version, commit, notes, tagger }: Wanted): Promise<string> {
    if (versionOf(version) === undefined) throw new Failure(`\`${version.replace(/\s+/g, " ")}\` is not a version such as v1.2.3`);
    if (notes.trim() === "") throw new Failure("The notes are empty");
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new Failure(`\`${commit}\` is not a commit`);
    for (const branch of ["main", "main-green"]) {
        const now = (await expect(ask("GET", `repos/${repository}/git/ref/heads/${branch}`), `Cannot read ${branch}`)).object.sha as string;
        if (now !== commit) throw new Failure(`${branch} is at ${now} now, and the release was asked and approved for ${commit}: nothing was tagged. Ask again`);
    }
    const existing = await ask("GET", `repos/${repository}/git/ref/tags/${version}`);
    if (existing.status === 200) throw new Failure(`${version} exists already, and a version is never made twice: nothing was tagged`);
    // Only "it is not there" lets the tag be made: an error of GitHub is not an answer.
    if (existing.status !== 404) await expect(Promise.resolve(existing), `Cannot read whether ${version} exists`);
    const tag = await expect(ask("POST", `repos/${repository}/git/tags`, { tag: version, message: notes, object: commit, type: "commit", tagger }), `Cannot write the message of ${version}`);
    const created = await ask("POST", `repos/${repository}/git/refs`, { ref: `refs/tags/${version}`, sha: tag.sha });
    // What GitHub answers when a ruleset restricts who creates the ref: 422, "Repository rule violations found".
    if ([403, 422].includes(created.status) && /rule violations|restricted/i.test(String(created.body?.message))) {
        throw new Failure(`The identity \`${IDENTITY}\` may not create ${version}: the ruleset of the tags \`v*\` does not let the App of the credential broker through. cocreiamo/organization declares who may (README, "Working here"). Nothing was released`);
    }
    await expect(Promise.resolve(created), `Cannot create ${version}`);
    return `${version} is at ${commit}: the release follows by itself`;
}
