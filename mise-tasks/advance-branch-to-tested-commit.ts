#!/usr/bin/env node
//MISE description="Move a branch forward to the commit that has just passed every test (called by the workflow)"
import { advanceBranch } from "../lib/advance-branch.ts";
import { github } from "../lib/github.ts";
import { required, task } from "../lib/task.ts";

await task(async () => {
    const { GH_TOKEN, GITHUB_REPOSITORY, BRANCH, COMMIT } = required(["GH_TOKEN", "GITHUB_REPOSITORY", "BRANCH", "COMMIT"]);
    console.log(await advanceBranch(github(GH_TOKEN), GITHUB_REPOSITORY, BRANCH, COMMIT));
});
