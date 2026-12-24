#!/usr/bin/env node
//MISE description="Refresh the dependencies after a pull, of the root and of each project in a folder"
import { foldersWith } from "../../lib/projects.ts";
import { run } from "../../lib/run.ts";
import { task } from "../../lib/task.ts";

await task(() => {
    // No package runs a program of its own while it is installed.
    for (const folder of foldersWith("package-lock.json")) run("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: folder });
});
