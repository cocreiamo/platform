// Plans or applies what the resources.yaml of a project asks for, one component after the other.
// With neither a pull request nor a change to apply, it only looks whether somebody changed something by hand: look.ts.
// On main it applies the plan that the pull request showed; run again after that, it says so and changes nothing.
// A plan that would destroy something needs a word in resources.yaml, on the pull request and again on main: destroys.ts.
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stringify } from "yaml";
import { required } from "../lib/inputs.ts";
import { run, runAndRead } from "../lib/run.ts";
import { Failure, task } from "../lib/task.ts";
import { refusals } from "./destroys.ts";
import { look, type Planned } from "./look.ts";
import { declarationOf, stackOf, type Held } from "./request.ts";
import { outcomeOf } from "./reviewed-plan.ts";
import { heldIn } from "./state.ts";

await task(async () => {
    // The repository is known by its number: nothing here may depend on its name, which a person can change. The name
    // is only written beside the number, for people.
    const { ACCESS, PROJECT, GITHUB_EVENT_NAME, GITHUB_REPOSITORY_ID, GITHUB_REPOSITORY } = required(["ACCESS", "PROJECT", "GITHUB_EVENT_NAME", "GITHUB_REPOSITORY_ID", "GITHUB_REPOSITORY"]);
    // The state, under the names that the S3 backend reads.
    const storage = required(["CLOUDFLARE_R2_ACCESS_KEY_ID", "CLOUDFLARE_R2_SECRET_ACCESS_KEY", "CLOUDFLARE_R2_SESSION_TOKEN", "CLOUDFLARE_R2_ENDPOINT"]);
    const file = join(PROJECT, "resources.yaml");
    const text = existsSync(file) ? readFileSync(file, "utf8") : "";
    const write = (held: Held): string[] => {
        const stack = stackOf(text, { id: GITHUB_REPOSITORY_ID, name: GITHUB_REPOSITORY }, held);
        writeFileSync(join(import.meta.dirname, "production.yaml"), stringify(stack));
        return Object.keys((stack as { components: { terraform: object } }).components.terraform);
    };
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
            // Every component asks for the same provider, some 200 MB: the first downloads it here and the others
            // use it. OpenTofu checks it against the .terraform.lock.hcl of each component all the same. The folder
            // ends with the job: nothing is kept between runs.
            TF_PLUGIN_CACHE_DIR: mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), "tofu-plugins-")),
        },
    };
    // What each state holds is read first, and told to its component: a record that the state of this repository holds
    // is of this repository, whatever its comment says. Atmos needs the stack to find a state, so it is written twice.
    const held: Record<string, string[]> = {};
    for (const component of write({})) {
        const ids = heldIn(run("atmos", ["terraform", "show", component, "--stack", "production", "--", "-json"], { ...where, capture: true }).output);
        console.log(`${component}: the state of this repository holds ${ids.length} resources`);
        held[component] = ids;
    }
    const asked = write(held);
    const looks = ACCESS !== "write" && GITHUB_EVENT_NAME !== "pull_request";
    const words = declarationOf(text).destroys ?? [];
    const refuse = (found: string[]) => {
        if (found.length > 0) throw new Failure(found.join("\n"));
    };
    const changed: string[] = [];
    const shown: Record<string, Planned[]> = {};
    for (const component of readdirSync(join(import.meta.dirname, "components")).filter((each) => asked.includes(each))) {
        const args = ([verb = "", ...options]: string[]) => ["terraform", verb, component, "--stack", "production", ...options];
        if (ACCESS === "write") {
            // Before anything changes: the file on main must itself allow what this apply would destroy.
            refuse(refusals({ [component]: look(component, where) }, words, false));
            const deploy = await runAndRead("atmos", args(["deploy", "--ci"]), where);
            const outcome = outcomeOf(deploy, () => look(component, where));
            if (outcome === "failed") throw new Failure(`atmos terraform ended with ${deploy.status}`);
            if (outcome === "applied before") console.log(`${component}: the reviewed plan was already applied. What is online is what resources.yaml says, and nothing was changed.`);
        } else if (looks) {
            if (look(component, where).length > 0) changed.push(component);
        } else {
            // The plan that a person reads and main applies is shown and kept first; then it is read for what it destroys.
            run("atmos", args(["plan", "--ci"]), where);
            shown[component] = look(component, where);
        }
    }
    refuse(refusals(shown, words, true));
    if (changed.length > 0) throw new Failure(`Not as resources.yaml says: ${changed.join(", ")}. Somebody changed it by hand, or the last change was not applied.`);
});
