// runner-node:write-job-needs writes job-needs.yml from the costs of the inherited checks; with --check, which is
// check:job-needs, it writes nothing and fails when the file is not what it would write. The numbers and what they
// mean are in job-needs.ts.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { text } from "./job-needs.ts";
import { Failure, task } from "../lib/task.ts";

const file = join(import.meta.dirname, "job-needs.yml");

await task(() => {
    const options = process.argv.slice(2);
    if (options.length > 1 || (options.length === 1 && options[0] !== "--check")) throw new Failure("The only option is --check, which writes nothing: node runner-node/write-job-needs.ts [--check]");
    const wanted = text();
    if (options.length === 0) {
        writeFileSync(file, wanted);
        return;
    }
    if (!existsSync(file) || readFileSync(file, "utf8") !== wanted) {
        throw new Failure("runner-node/job-needs.yml is not what the costs of the inherited checks say (inherited/costs.ts, runner-node/job-needs.ts), so the apply of a node would judge the size of a job VM by old numbers: run `mise run runner-node:write-job-needs` and commit the file");
    }
});
