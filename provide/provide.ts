// Plans or applies what the resources.yaml of a project asks for, one component after the other.
// With neither a pull request nor a change to apply, it only looks whether somebody changed something by hand.
// On main it applies the plan that the pull request showed; run again after that, it says so and changes nothing.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stringify } from "yaml";
import { required } from "../lib/inputs.ts";
import { run, runAndRead } from "../lib/run.ts";
import { Failure, task } from "../lib/task.ts";
import { stackOf } from "./request.ts";
import { outcomeOf } from "./reviewed-plan.ts";

await task(async () => {
    const { ACCESS, PROJECT, GITHUB_EVENT_NAME, GITHUB_REPOSITORY, GITHUB_REPOSITORY_ID } = required(["ACCESS", "PROJECT", "GITHUB_EVENT_NAME", "GITHUB_REPOSITORY", "GITHUB_REPOSITORY_ID"]);
    // The state, under the names that the S3 backend reads.
    const storage = required(["CLOUDFLARE_R2_ACCESS_KEY_ID", "CLOUDFLARE_R2_SECRET_ACCESS_KEY", "CLOUDFLARE_R2_SESSION_TOKEN", "CLOUDFLARE_R2_ENDPOINT"]);
    const file = join(PROJECT, "resources.yaml");
    const stack = stackOf(existsSync(file) ? readFileSync(file, "utf8") : "", { repository: GITHUB_REPOSITORY, id: GITHUB_REPOSITORY_ID });
    writeFileSync(join(import.meta.dirname, "production.yaml"), stringify(stack));
    const asked = Object.keys((stack as { components: { terraform: object } }).components.terraform);
    const looks = ACCESS !== "write" && GITHUB_EVENT_NAME !== "pull_request";
    // A plan that nobody reviews must not be kept: the next change on main could take it for a reviewed one.
    const look = ["plan", "--skip-planfile", "-detailed-exitcode"];
    const changed: string[] = [];
    for (const component of readdirSync(join(import.meta.dirname, "components")).filter((each) => asked.includes(each))) {
        const args = ([verb = "", ...options]: string[]) => ["terraform", verb, component, "--stack", "production", ...options];
        const where = {
            // In the clone of the project: Atmos finds the reviewed plan by its commit.
            cwd: PROJECT,
            env: {
                ATMOS_CLI_CONFIG_PATH: import.meta.dirname,
                ATMOS_BASE_PATH: import.meta.dirname,
                AWS_ACCESS_KEY_ID: storage.CLOUDFLARE_R2_ACCESS_KEY_ID,
                AWS_SECRET_ACCESS_KEY: storage.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
                AWS_SESSION_TOKEN: storage.CLOUDFLARE_R2_SESSION_TOKEN,
                AWS_ENDPOINT_URL_S3: storage.CLOUDFLARE_R2_ENDPOINT,
            },
        };
        if (ACCESS === "write") {
            const deploy = await runAndRead("atmos", args(["deploy", "--ci"]), where);
            const outcome = outcomeOf(deploy, () => run("atmos", args(look), { ...where, accept: [0, 1, 2] }).status);
            if (outcome === "failed") throw new Failure(`atmos terraform ended with ${deploy.status}`);
            if (outcome === "applied before") console.log(`${component}: the reviewed plan was already applied. What is online is what resources.yaml says, and nothing was changed.`);
        } else if (looks) {
            if (run("atmos", args(look), { ...where, accept: [0, 2] }).status === 2) changed.push(component);
        } else {
            run("atmos", args(["plan", "--ci"]), where);
        }
    }
    if (changed.length > 0) throw new Failure(`Not as resources.yaml says: ${changed.join(", ")}. Somebody changed it by hand, or the last change was not applied.`);
});
