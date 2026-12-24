// Creates the GitHub release of the tag with its files, and with the signature and provenance of a public repository.
// A tag that carries a message gives the release its notes: the message, then the list of changes that GitHub makes.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { messageObject, provenanceLine, releaseFiles } from "./release.ts";
import { required } from "../lib/inputs.ts";
import { run } from "../lib/run.ts";
import { Failure, task } from "../lib/task.ts";
import { tool } from "../lib/tool.ts";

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
    // The message of the tag, when it has one, opens the notes: what a person wrote comes before the list that GitHub makes.
    const gh = tool("gh");
    const api = (path: string) => JSON.parse(run(gh, ["api", `repos/${given.REPOSITORY}/${path}`], { capture: true }).output);
    const object = messageObject(api(`git/ref/tags/${tag}`));
    const notes = join(given.OUT, "..", "release-notes.md");
    if (object !== undefined) writeFileSync(notes, String(api(`git/tags/${object}`).message));
    run(gh, ["release", "create", tag, "--repo", given.REPOSITORY, "--verify-tag", ...(object === undefined ? [] : ["--notes-file", notes]), "--generate-notes", "--title", tag, ...prerelease, ...Object.values(files).map((file) => join(given.OUT, file))]);
});
