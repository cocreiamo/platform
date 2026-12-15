#!/usr/bin/env node
//MISE description="Workflows are valid, pinned and use minimal permissions"
import { existsSync } from "node:fs";
import { run } from "../../../lib/run.ts";
import { task } from "../../../lib/task.ts";

await task(() => {
    if (!existsSync(".github/workflows")) return;
    run("actionlint", []);
    run("zizmor", ["--offline", "--quiet", "."]);
});
