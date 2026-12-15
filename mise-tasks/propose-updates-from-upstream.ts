#!/usr/bin/env node
//MISE description="Open a pull request in each fork that is behind its upstream (called by the workflow)"
import { github } from "../lib/github.ts";
import { forks, proposeUpdate } from "../lib/propose-updates.ts";
import { Failure, required, task } from "../lib/task.ts";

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
