import { github } from "../lib/github.ts";
import { forks, proposeUpdate } from "./propose-updates.ts";
import { required } from "../lib/inputs.ts";
import { Failure, task } from "../lib/task.ts";

await task(async () => {
    const ask = github(required(["GH_TOKEN"]).GH_TOKEN);
    const failed: string[] = [];
    // One fork that fails does not stop the others.
    for (const fork of await forks(ask)) {
        try {
            console.log(`${fork}: ${await proposeUpdate(ask, fork)}`);
        } catch (error) {
            failed.push(`${fork}: ${(error as Error).message}`);
        }
    }
    if (failed.length > 0) throw new Failure(failed.join("; "));
});
