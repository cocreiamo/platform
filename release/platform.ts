// Releases the platform: `mise run release:platform v1.2.3`, by an administrator, on main. It refuses a release that
// must not go out (asked.ts has the reasons), and otherwise asks GitHub to make the tag and the release on the commit
// that main holds. GitHub makes both: no workflow runs, and nobody can change the release afterwards.
// A repository takes the platform by the tag, from git: there is no archive to sign. Renovate then proposes the
// version in every repository that follows.
import { join } from "node:path";
import { commitsSince, newest, refsOf, refusals, releaseCommand } from "./asked.ts";
import { imageOf } from "../job-image/job-image.ts";
import { run } from "../lib/run.ts";
import { tool } from "../lib/tool.ts";
import { Failure, task } from "../lib/task.ts";
import { repositories } from "../migrate/fixtures.ts";
import { breakingReleases } from "../migrate/migration.ts";

await task(async () => {
    const version = process.argv[2] ?? "";
    run("git", ["fetch", "--quiet", "--tags", "origin", "main"]);
    const { commits, ...refs } = refsOf(run("git", ["ls-remote", "origin", "refs/heads/main", "refs/tags/*"], { capture: true }).output);
    const commit = run("git", ["rev-parse", "HEAD"], { capture: true }).output.trim();
    const since = run("git", commitsSince(refs.tags, commits, commit), { capture: true }).output.split("\0").map((message) => message.trim()).filter((message) => message !== "");
    // The files of the checkout: `ofThePlace` refuses a checkout that is not the commit of main.
    const lines = refusals({ version, commit, ...refs, since, image: imageOf(join(import.meta.dirname, "..")) }, breakingReleases, repositories);
    if (lines.length > 0) throw new Failure(lines.join("\n"));
    run(tool("gh"), releaseCommand(version, commit, breakingReleases, newest(refs.tags)));
    console.log(`${version} is released from ${commit}, with ${since.length} commits since the release before`);
});
