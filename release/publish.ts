// Creates the GitHub release of the tag with its files, and with the signature and provenance of a public repository.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { provenanceLine, releaseFiles } from "./release.ts";
import { required } from "../lib/inputs.ts";
import { run } from "../lib/run.ts";
import { Failure, task } from "../lib/task.ts";

await task(() => {
    const given = required(["REPOSITORY", "TAG", "OUT"]);
    const dryRun = process.env.DRY_RUN === "true";
    const signed = process.env.PRIVATE !== "true";
    const tag = dryRun ? "v0.0.0-dry-run" : given.TAG;
    const files = releaseFiles(given.REPOSITORY, tag, signed);
    for (const file of [files.archive, files.sbom]) if (!existsSync(join(given.OUT, file))) throw new Failure(`${file} was not prepared`);
    if (dryRun) {
        console.log(`A release of ${given.REPOSITORY} would hold: ${Object.values(files).join(", ")}${signed ? "" : " (private: not signed)"}`);
        return;
    }
    if (files.signature && files.provenance) {
        const bundle = required(["BUNDLE"]).BUNDLE;
        copyFileSync(bundle, join(given.OUT, files.signature));
        writeFileSync(join(given.OUT, files.provenance), provenanceLine(readFileSync(bundle, "utf8")));
    }
    const prerelease = tag.includes("-") ? ["--prerelease"] : [];
    run("gh", ["release", "create", tag, "--repo", given.REPOSITORY, "--verify-tag", "--generate-notes", "--title", tag, ...prerelease, ...Object.values(files).map((file) => join(given.OUT, file))]);
});
