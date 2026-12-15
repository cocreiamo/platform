import { advanceBranch } from "./advance-branch.ts";
import { github } from "../lib/github.ts";
import { required } from "../lib/inputs.ts";
import { task } from "../lib/task.ts";

await task(async () => {
    const { GH_TOKEN, GITHUB_REPOSITORY, BRANCH, COMMIT } = required(["GH_TOKEN", "GITHUB_REPOSITORY", "BRANCH", "COMMIT"]);
    console.log(await advanceBranch(github(GH_TOKEN), GITHUB_REPOSITORY, BRANCH, COMMIT));
});
