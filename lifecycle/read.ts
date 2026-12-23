// Run by lifecycle.yml, in a job with no credential: reads the event and the resources.yaml of the repository, and
// tells the next jobs which of them run.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { hand, required } from "../lib/inputs.ts";
import { run } from "../lib/run.ts";
import { task } from "../lib/task.ts";
import { jobsFor } from "./lifecycle.ts";

await task(() => {
    const { PROJECT, EVENT, REF } = required(["PROJECT", "EVENT", "REF"]);
    const file = join(PROJECT, "resources.yaml");
    // The clone holds the commit and its first parent: for a pull request, the merge and the branch it goes into.
    const changed = ["push", "pull_request"].includes(EVENT) ? run("git", ["diff", "--name-only", "HEAD^1", "HEAD"], { cwd: PROJECT, capture: true }).output.split("\n").filter(Boolean) : [];
    const jobs = jobsFor({ name: EVENT, ref: REF, do: process.env.DO ?? "", day: process.env.DAY ?? "", changed }, existsSync(file) ? readFileSync(file, "utf8") : "");
    console.log(Object.entries(jobs).filter(([, value]) => value && value !== "{}").map(([name, value]) => `${name}: ${name.startsWith("hosting") ? "declared" : value}`).join("\n") || "nothing to do");
    hand("GITHUB_OUTPUT", jobs);
});
