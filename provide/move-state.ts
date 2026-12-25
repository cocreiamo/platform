// Gives the state of one component of one repository another name, after the component was renamed here.
//
// provide.yml runs it when a person asks the repository, by hand and on main, to `move-state`: the job names the
// repository by its number and holds a credential that opens its states alone. That is the way.
//
// A person at a computer, signed in with `gh auth login` and `wrangler login`, runs the same when the pipeline cannot:
//
//   mise run provide:move-state cocreiamo/rossi telemetry vitals
//
// What follows the three names goes to wrangler: `--local --persist-to <folder>` tries it on a bucket of this computer.
// Either way it is done once for each repository that has the component, before the first plan with the new name.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../lib/run.ts";
import { Failure, task } from "../lib/task.ts";
import { tool } from "../lib/tool.ts";
import { withTheCredentialOfTheJob, withTheSignInOfAPerson } from "./state-bucket.ts";
import { moveState } from "./state.ts";

await task(() => {
    const [repository, from, to, ...options] = process.argv.slice(2);
    if (!repository || !from || !to) throw new Failure("Name the repository, the old name of the component and the new one: mise run provide:move-state cocreiamo/rossi telemetry vitals");
    // The states are kept under the number of the repository: a name can be taken by others, a number cannot.
    const id = /^\d+$/.test(repository) ? repository : run(tool("gh"), ["api", `repos/${repository}`, "--jq", ".id"], { capture: true }).output.trim();
    const folder = mkdtempSync(join(tmpdir(), "state-"));
    try {
        // The broker gave the job this credential; a person has none, and wrangler knows who they are.
        const storage = process.env.CLOUDFLARE_R2_ACCESS_KEY_ID ? withTheCredentialOfTheJob(process.env, folder) : withTheSignInOfAPerson(options, folder);
        console.log(moveState(storage, id, from, to));
    } finally {
        rmSync(folder, { recursive: true });
    }
});
