#!/usr/bin/env node
//MISE description="Refresh the dependencies after a pull"
import { existsSync } from "node:fs";
import { run } from "../../lib/run.ts";
import { task } from "../../lib/task.ts";

await task(() => {
    // No package runs a program of its own while it is installed.
    if (existsSync("package-lock.json")) run("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"]);
});
