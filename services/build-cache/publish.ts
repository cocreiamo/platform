import { run } from "../../lib/run.ts";
import { task } from "../../lib/task.ts";

await task(() => {
    run("node_modules/.bin/wrangler", ["deploy", "--config", "services/build-cache/wrangler.jsonc"]);
});
