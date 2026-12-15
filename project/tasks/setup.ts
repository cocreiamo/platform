#!/usr/bin/env node
//MISE description="Prepare a fresh clone: the dependencies and the git hooks"
import { run } from "../../lib/run.ts";
import { task } from "../../lib/task.ts";

await task(() => {
    run("mise", ["run", "update"]);
    // Hooks can be skipped, so the pipeline repeats the check.
    run("mise", ["generate", "git-pre-commit", "--write", "--hook", "pre-push", "--task", "check"]);
    run("mise", ["generate", "git-pre-commit", "--write", "--hook", "commit-msg", "--task", "check-commit-message"]);
});
