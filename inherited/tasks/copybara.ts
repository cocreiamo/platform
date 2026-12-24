#!/usr/bin/env node
//MISE description="Copy the code of another repository here, at the version copy.bara.sky pins: mise run copybara <workflow>"
// Copybara pushes the copy to the branch the workflow names; it reaches main by a pull request. The first time, add
// --init-history. List the copied folders in .copied, so that our checks skip the code of others.
import { copybaraJar } from "../../lib/copybara.ts";
import { run } from "../../lib/run.ts";
import { Failure, task } from "../../lib/task.ts";
import { tool } from "../../lib/tool.ts";

await task(async () => {
    const [workflow, ...rest] = process.argv.slice(2);
    if (!workflow) throw new Failure("Name a workflow of copy.bara.sky: mise run copybara <workflow>");
    // 4: the copy already holds that version.
    if (run(tool("java"), ["-jar", await copybaraJar(), "migrate", "copy.bara.sky", workflow, ...rest], { accept: [0, 4] }).status === 4) console.log("Nothing to copy: it is there already");
});
