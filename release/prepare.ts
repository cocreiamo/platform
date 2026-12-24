// Writes the archive of the source at the tag and its SBOM, the files that the next steps sign and publish.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { notMigrated } from "./breaking.ts";
import { releaseFiles } from "./release.ts";
import { hand, required } from "../lib/inputs.ts";
import { run } from "../lib/run.ts";
import { Failure, task } from "../lib/task.ts";
import { repositories } from "../migrate/fixtures.ts";
import { breakingReleases } from "../migrate/migration.ts";

await task(() => {
    const given = required(["REPOSITORY", "TAG", "PROJECT", "OUT"]);
    const dryRun = process.env.DRY_RUN === "true";
    // The platform releases itself with this command too, and it is the one project that others follow: before
    // anything is written or signed, its breaking release has its migration. The files read are those of this
    // command, which is the platform at the tag, not those of the project.
    if (process.env.OF_THE_PLATFORM === "true" && !dryRun) {
        const refusal = notMigrated(given.TAG, breakingReleases, repositories);
        if (refusal !== undefined) throw new Failure(refusal);
    }
    // A dry run is no release: it names its files as a version would, from the commit it runs on.
    const files = releaseFiles(given.REPOSITORY, dryRun ? "v0.0.0-dry-run" : given.TAG, false);
    mkdirSync(given.OUT, { recursive: true });
    const prefix = `${files.archive.replace(/\.tar\.gz$/, "")}/`;
    run("git", ["archive", "--format=tar.gz", `--prefix=${prefix}`, "-o", join(given.OUT, files.archive), dryRun ? "HEAD" : `refs/tags/${given.TAG}`], { cwd: given.PROJECT });
    run("trivy", ["fs", "--quiet", "--format", "cyclonedx", "--skip-dirs", ".git", "--output", join(given.OUT, files.sbom), given.PROJECT]);
    hand("GITHUB_OUTPUT", { files: join(given.OUT, "*") });
    console.log(`Prepared ${files.archive} and ${files.sbom}`);
});
