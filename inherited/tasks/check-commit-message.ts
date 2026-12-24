#!/usr/bin/env node
//MISE description="The message follows Conventional Commits (called by git)"
//MISE hide=true
import { join } from "node:path";
import { run } from "../../lib/run.ts";
import { Failure, task } from "../../lib/task.ts";
import { tool } from "../../lib/tool.ts";

await task(() => {
    const file = process.argv[2];
    if (!file) throw new Failure("git gives the file of the message");
    if (run(tool("committed"), ["--config", join(import.meta.dirname, "../commit-message.toml"), "--commit-file", file], { accept: [0, 1] }).status !== 0) {
        throw new Failure('Write it like "fix: show the phone number on small screens". Types: feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert');
    }
});
