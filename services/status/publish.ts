import { statSync, writeFileSync } from "node:fs";
import { withFreshToken } from "../../lib/fresh-token.ts";
import { required } from "../../lib/inputs.ts";
import { run } from "../../lib/run.ts";
import { Failure, task } from "../../lib/task.ts";

await task(async () => {
    const { COMMIT } = required(["COMMIT"]);
    for (const file of ["checker/index.js", "page/_worker.js/index.js"]) {
        if (!statSync(`services/status/built/status/${file}`, { throwIfNoEntry: false })?.size) throw new Failure(`The artifact 'built' has no status/${file}`);
    }
    // The server code sits beside the public files and must not be served as one of them.
    writeFileSync("services/status/built/status/page/.assetsignore", "_worker.js\n_routes.json\n");
    const deploy = (worker: string) => void run("node_modules/.bin/wrangler", ["deploy", "--config", `services/status/${worker}.wrangler.jsonc`, "--message", COMMIT]);
    // The checker first: it writes what the page reads.
    await withFreshToken(() => deploy("checker"));
    deploy("page");
});
