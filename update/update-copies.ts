import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copybaraJar } from "../lib/copybara.ts";
import { github, expect } from "../lib/github.ts";
import { required } from "../lib/inputs.ts";
import { run } from "../lib/run.ts";
import { Failure, task } from "../lib/task.ts";
import { proposeNewCopies } from "./copies.ts";

await task(async () => {
    const { GH_TOKEN } = required(["GH_TOKEN"]);
    const ask = github(GH_TOKEN);
    const jar = await copybaraJar();
    // Git reads the token from the environment, so it is in no URL and no file. The committer is in git's configuration
    // too: Copybara refuses to push unless `git config -l` shows user.name and user.email (GitDestination.java,
    // verifyUserInfoConfigured), and a runner has neither.
    const basic = Buffer.from(`x-access-token:${GH_TOKEN}`).toString("base64");
    const committer = { name: "Cocreiamo", email: "81918410+iambilotta@users.noreply.github.com" };
    const env = {
        GIT_CONFIG_COUNT: "3",
        GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
        GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
        GIT_CONFIG_KEY_1: "user.name",
        GIT_CONFIG_VALUE_1: committer.name,
        GIT_CONFIG_KEY_2: "user.email",
        GIT_CONFIG_VALUE_2: committer.email,
        GIT_COMMITTER_NAME: committer.name,
        GIT_COMMITTER_EMAIL: committer.email,
    };
    const copy = (config: string, workflow: string, branch: string) => {
        const folder = mkdtempSync(join(tmpdir(), "copybara-"));
        writeFileSync(join(folder, "copy.bara.sky"), config);
        // 4: nothing to copy, as when a release changes no file.
        run("java", ["-jar", jar, "migrate", join(folder, "copy.bara.sky"), workflow, "--git-destination-fetch", branch, "--git-destination-push", branch], { env, accept: [0, 4] });
    };
    const failed: string[] = [];
    // One repository that fails does not stop the others.
    for (let page = 1; ; page++) {
        const { repositories } = await expect<{ repositories: { full_name: string; archived: boolean }[] }>(ask("GET", `installation/repositories?per_page=100&page=${page}`), "Cannot list the repositories");
        for (const { full_name, archived } of repositories) {
            if (archived) continue;
            try {
                for (const line of await proposeNewCopies(ask, full_name, copy)) console.log(`${full_name} ${line}`);
            } catch (error) {
                failed.push(`${full_name}: ${(error as Error).message}`);
            }
        }
        if (repositories.length < 100) break;
    }
    if (failed.length > 0) throw new Failure(failed.join("; "));
});
