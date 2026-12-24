// Creates the version tag of a release that was asked and approved: the last step of the job of platform-release.yml
// that waits in the environment `release`. What it asks again, and what it says when it may not, is in version-tag.ts.
import { createTag, tokenGiven } from "./version-tag.ts";
import { github } from "../lib/github.ts";
import { required } from "../lib/inputs.ts";
import { task } from "../lib/task.ts";

await task(async () => {
    const token = tokenGiven(process.env.GH_TOKEN);
    const given = required(["VERSION", "NOTES", "COMMIT", "GITHUB_REPOSITORY", "GITHUB_ACTOR", "GITHUB_ACTOR_ID"]);
    // The author of the tag is who asked for the release, by the address that GitHub gives every account.
    const tagger = { name: given.GITHUB_ACTOR, email: `${given.GITHUB_ACTOR_ID}+${given.GITHUB_ACTOR}@users.noreply.github.com`, date: new Date().toISOString() };
    console.log(await createTag(github(token), { repository: given.GITHUB_REPOSITORY, version: given.VERSION, commit: given.COMMIT, notes: given.NOTES, tagger }));
});
