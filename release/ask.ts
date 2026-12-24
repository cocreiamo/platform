// Refuses a release of the platform that must not go out, before anybody is asked to approve it: the first job of
// platform-release.yml. The reasons are in asked.ts. This reads the facts: the branches and the tags from the
// repository as it is now, the commits since the newest release from the checkout, the environment from GitHub.
import { commitsSince, ENVIRONMENT, refsOf, refusals, environmentOf } from "./asked.ts";
import { github } from "../lib/github.ts";
import { required } from "../lib/inputs.ts";
import { run } from "../lib/run.ts";
import { Failure, task } from "../lib/task.ts";
import { repositories } from "../migrate/fixtures.ts";
import { breakingReleases } from "../migrate/migration.ts";

await task(async () => {
    const given = required(["VERSION", "GITHUB_REPOSITORY", "GITHUB_REF", "GITHUB_SHA", "GH_TOKEN"]);
    const { commits, ...refs } = refsOf(run("git", ["ls-remote", "origin", "refs/heads/main", "refs/heads/main-green", "refs/tags/*"], { capture: true }).output);
    const since = run("git", commitsSince(refs.tags, commits, given.GITHUB_SHA), { capture: true }).output.split("\0").map((message) => message.trim()).filter((message) => message !== "");
    const ask = github(given.GH_TOKEN);
    const environment = `repos/${given.GITHUB_REPOSITORY}/environments/${ENVIRONMENT}`;
    const [said, policies] = [await ask("GET", environment), await ask("GET", `${environment}/deployment-branch-policies`)];
    const lines = refusals(
        { version: given.VERSION, notes: process.env.NOTES ?? "", ref: given.GITHUB_REF, commit: given.GITHUB_SHA, ...refs, since, environment: environmentOf([said.status, said.body], [policies.status, policies.body]) },
        breakingReleases,
        repositories,
    );
    if (lines.length > 0) throw new Failure(lines.join("\n"));
    console.log(`${given.VERSION} may be released from ${given.GITHUB_SHA}, with ${since.length} commits since the release before: an administrator is asked to approve`);
});
