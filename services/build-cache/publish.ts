import { run } from "../../lib/run.ts";
import { task } from "../../lib/task.ts";
import { WRANGLER } from "../../lib/wrangler.ts";

await task(() => {
    run(WRANGLER, ["deploy", "--config", "services/build-cache/wrangler.jsonc"]);
});
