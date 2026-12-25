#!/usr/bin/env node
//MISE description="Workflows are valid, pinned and use minimal permissions"
import { existsSync } from "node:fs";
import { join } from "node:path";
import { copied } from "../../../lib/copied.ts";
import { run } from "../../../lib/run.ts";
import { task } from "../../../lib/task.ts";
import { tool } from "../../../lib/tool.ts";

await task(() => {
    if (!existsSync(".github/workflows")) return;
    run(tool("actionlint"), []);
    // Ours only: the workflows in the code of others that .copied files list never run here.
    const theirs = copied().map((each) => new RegExp(each));
    const ours = run("git", ["ls-files", "-z", "--", ".github/workflows/*.yml", ".github/workflows/*.yaml", "action.yml", "action.yaml", "**/action.yml", "**/action.yaml"], { capture: true })
        .output.split("\0")
        .filter((path) => path !== "" && !theirs.some((each) => each.test(path)));
    // Our own configuration, by name: zizmor then reads none of the repository, which could switch a rule off.
    run(tool("zizmor"), ["--offline", "--quiet", "--config", join(import.meta.dirname, "../../zizmor.yml"), ...ours]);
});
