import { statSync } from "node:fs";
import { required } from "../../lib/inputs.ts";
import { run } from "../../lib/run.ts";
import { Failure, task } from "../../lib/task.ts";

await task(() => {
    const { SITE, COMMIT } = required(["SITE", "COMMIT"]);
    if (!statSync("publish/site/built/site/index.html", { throwIfNoEntry: false })?.size) {
        throw new Failure("The built site has no index.html: `publish.site.built-files` of resources.yaml names the folder the build writes");
    }
    run("node_modules/.bin/wrangler", ["deploy", "--config", "publish/site/wrangler.jsonc", "--name", SITE, "--message", COMMIT]);
});
