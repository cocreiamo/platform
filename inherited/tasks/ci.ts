#!/usr/bin/env node
//MISE description="Everything a pull request must pass: update beside the inherited checks, then the checks of the project, build and test, those that the project has. `mise run ci build`: update and build alone, as main does after the merge queue"
import { foldersWith } from "../../lib/projects.ts";
import { run } from "../../lib/run.ts";
import { Failure, task } from "../../lib/task.ts";
import { runStages, stagesOf, startWithMise, type Task } from "../ci.ts";

await task(async () => {
    const [only, ...rest] = process.argv.slice(2);
    if (rest.length > 0 || (only !== undefined && only !== "build")) throw new Failure("mise run ci runs everything; mise run ci build runs update and build alone. It takes no other word");
    // With the hidden ones: `check` runs every `check:<name>`, also one that `mise tasks` does not list.
    const tasks = JSON.parse(run("mise", ["tasks", "ls", "--json", "--hidden"], { capture: true }).output) as Task[];
    const { start, stopAll } = startWithMise();
    // A step that is kept has a process group of its own, which the terminal does not reach.
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
        stopAll();
        process.exit(1);
    });
    await runStages(stagesOf(tasks, import.meta.dirname, foldersWith("lighthouserc.json").length > 0, only), start);
});
