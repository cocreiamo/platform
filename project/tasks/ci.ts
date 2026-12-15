#!/usr/bin/env node
//MISE description="Everything a pull request must pass: update, check, build and test, those that the project has"
import { existsSync } from "node:fs";
import { run } from "../../lib/run.ts";
import { task } from "../../lib/task.ts";

await task(() => {
    const tasks = JSON.parse(run("mise", ["tasks", "ls", "--json"], { capture: true }).output) as { name: string }[];
    const steps = ["update", "check", "build", "test"].filter((step) => tasks.some(({ name }) => name === step));
    // A project that says how good its pages must be has them measured.
    if (existsSync("lighthouserc.json")) steps.push("measure-pages");
    for (const step of steps) run("mise", ["run", step]);
});
