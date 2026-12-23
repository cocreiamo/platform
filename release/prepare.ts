// Writes the archive of the source at the tag and its SBOM, the files that the next steps sign and publish.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { releaseFiles } from "./release.ts";
import { hand, required } from "../lib/inputs.ts";
import { run } from "../lib/run.ts";
import { task } from "../lib/task.ts";

await task(() => {
    const given = required(["REPOSITORY", "TAG", "PROJECT", "OUT"]);
    const dryRun = process.env.DRY_RUN === "true";
    // A dry run is no release: it names its files as a version would, from the commit it runs on.
    const files = releaseFiles(given.REPOSITORY, dryRun ? "v0.0.0-dry-run" : given.TAG, false);
    mkdirSync(given.OUT, { recursive: true });
    const prefix = `${files.archive.replace(/\.tar\.gz$/, "")}/`;
    run("git", ["archive", "--format=tar.gz", `--prefix=${prefix}`, "-o", join(given.OUT, files.archive), dryRun ? "HEAD" : `refs/tags/${given.TAG}`], { cwd: given.PROJECT });
    run("trivy", ["fs", "--quiet", "--format", "cyclonedx", "--skip-dirs", ".git", "--output", join(given.OUT, files.sbom), given.PROJECT]);
    hand("GITHUB_OUTPUT", { files: join(given.OUT, "*") });
    console.log(`Prepared ${files.archive} and ${files.sbom}`);
});
