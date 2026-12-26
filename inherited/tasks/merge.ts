#!/usr/bin/env node
//MISE description="Push this branch, wait until its pull request shows the commit, then ask the merge queue for it (/trunk merge)"
// The order and why are in ../merge.ts.
import { spawnSync } from "node:child_process";
import { run } from "../../lib/run.ts";
import { task } from "../../lib/task.ts";
import { tool } from "../../lib/tool.ts";
import { merge } from "../merge.ts";

await task(async () => {
    const gh = tool("gh");
    console.log(await merge({
        git: (args) => run("git", args, { capture: true }).output.trim(),
        gh: (args) => {
            const done = spawnSync(gh, args, { encoding: "utf8" });
            return { status: done.status ?? 1, output: `${done.stdout ?? ""}${done.status === 0 ? "" : (done.stderr ?? "")}` };
        },
    }));
});
