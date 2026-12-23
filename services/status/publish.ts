import { statSync, writeFileSync } from "node:fs";
import { withFreshToken } from "../../lib/fresh-token.ts";
import { required } from "../../lib/inputs.ts";
import { run } from "../../lib/run.ts";
import { Failure, task } from "../../lib/task.ts";
import { BUILT, ENTRY } from "./built.ts";

await task(async () => {
    const { COMMIT } = required(["COMMIT"]);
    for (const file of Object.values(ENTRY)) {
        if (!statSync(`${BUILT}/${file}`, { throwIfNoEntry: false })?.size) throw new Failure(`${BUILT} has no ${file}: \`mise run services:status:build\` writes it`);
    }
    // The server code sits beside the public files and must not be served as one of them.
    writeFileSync(`${BUILT}/page/.assetsignore`, "_worker.js\n_routes.json\n");
    const deploy = (worker: string) => void run("node_modules/.bin/wrangler", ["deploy", "--config", `services/status/${worker}.wrangler.jsonc`, "--message", COMMIT]);
    // The checker first: it writes what the page reads.
    await withFreshToken(() => deploy("checker"));
    deploy("page");
});
