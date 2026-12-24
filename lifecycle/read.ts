// Run by lifecycle.yml, in a job with no credential: reads the event and the resources.yaml of the repository, and
// tells the next jobs which of them run.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { hand, required } from "../lib/inputs.ts";
import { task } from "../lib/task.ts";
import { changedFiles } from "./changed-files.ts";
import { jobsFor } from "./lifecycle.ts";

await task(() => {
    const { PROJECT, EVENT, REF, ACTOR } = required(["PROJECT", "EVENT", "REF", "ACTOR"]);
    const file = join(PROJECT, "resources.yaml");
    const changed = ["push", "pull_request"].includes(EVENT) ? changedFiles(PROJECT) : [];
    const jobs = jobsFor({ name: EVENT, ref: REF, actor: ACTOR, headRef: process.env.HEAD_REF ?? "", do: process.env.DO ?? "", day: process.env.DAY ?? "", old: process.env.OLD ?? "", new: process.env.NEW ?? "", changed }, existsSync(file) ? readFileSync(file, "utf8") : "");
    console.log(Object.entries(jobs).filter(([, value]) => value && value !== "{}").map(([name, value]) => `${name}: ${name.startsWith("hosting") ? "declared" : value}`).join("\n") || "nothing to do");
    hand("GITHUB_OUTPUT", jobs);
});
