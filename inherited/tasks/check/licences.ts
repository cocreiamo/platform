#!/usr/bin/env node
//MISE description="Every file has a licence, as the REUSE specification asks"
// reuse is a tool of the platform, as the tools of the other commands: mise.lock of the platform records it, with the
// hash of every package it is made of in .mise/locks/pipx-reuse, and a package that changes no longer installs.
import { run } from "../../../lib/run.ts";
import { task } from "../../../lib/task.ts";
import { tool } from "../../../lib/tool.ts";

await task(() => {
    run(tool("reuse", "pipx:reuse"), ["lint"]);
});
