// Plans or applies what the resources.yaml of a project asks for, one component after the other.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stringify } from "yaml";
import { required } from "../lib/inputs.ts";
import { run } from "../lib/run.ts";
import { task } from "../lib/task.ts";
import { stackOf } from "./request.ts";

await task(() => {
    const { ACCESS, PROJECT, GITHUB_REPOSITORY, GITHUB_REPOSITORY_ID } = required(["ACCESS", "PROJECT", "GITHUB_REPOSITORY", "GITHUB_REPOSITORY_ID"]);
    // The state, under the names that the S3 backend reads.
    const storage = required(["CLOUDFLARE_R2_ACCESS_KEY_ID", "CLOUDFLARE_R2_SECRET_ACCESS_KEY", "CLOUDFLARE_R2_SESSION_TOKEN", "CLOUDFLARE_R2_ENDPOINT"]);
    const file = join(PROJECT, "resources.yaml");
    const stack = stackOf(existsSync(file) ? readFileSync(file, "utf8") : "", { repository: GITHUB_REPOSITORY, id: GITHUB_REPOSITORY_ID });
    writeFileSync(join(import.meta.dirname, "production.yaml"), stringify(stack));
    const asked = Object.keys((stack as { components: { terraform: object } }).components.terraform);
    for (const component of readdirSync(join(import.meta.dirname, "components")).filter((each) => asked.includes(each))) {
        // In the clone of the project: Atmos finds the reviewed plan by its commit.
        run("atmos", ["terraform", ACCESS === "write" ? "deploy" : "plan", component, "--stack", "production", "--ci"], {
            cwd: PROJECT,
            env: {
                ATMOS_CLI_CONFIG_PATH: import.meta.dirname,
                ATMOS_BASE_PATH: import.meta.dirname,
                AWS_ACCESS_KEY_ID: storage.CLOUDFLARE_R2_ACCESS_KEY_ID,
                AWS_SECRET_ACCESS_KEY: storage.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
                AWS_SESSION_TOKEN: storage.CLOUDFLARE_R2_SESSION_TOKEN,
                AWS_ENDPOINT_URL_S3: storage.CLOUDFLARE_R2_ENDPOINT,
            },
        });
    }
});
