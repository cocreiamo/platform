import { statSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { required } from "../../lib/inputs.ts";
import { run } from "../../lib/run.ts";
import { Failure, task } from "../../lib/task.ts";
import { WRANGLER } from "../../lib/wrangler.ts";
import { proveServed, writeVersion } from "../served.ts";

await task(async () => {
    const { SITE, COMMIT, ADDRESS } = required(["SITE", "COMMIT", "ADDRESS"]);
    if (!statSync("publish/site/built/site/index.html", { throwIfNoEntry: false })?.size) {
        throw new Failure("The built site has no index.html: `publish.site.built-files` of resources.yaml names the folder the build writes");
    }
    writeVersion("publish/site/built/site", COMMIT);
    run(WRANGLER, ["deploy", "--config", "publish/site/wrangler.jsonc", "--name", SITE, "--message", COMMIT]);
    await proveServed(ADDRESS, COMMIT, { fetch, wait, pause: Number(process.env.PATIENCE ?? 5000) });
});
