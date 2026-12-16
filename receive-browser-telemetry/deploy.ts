import { withFreshToken } from "../lib/fresh-token.ts";
import { run } from "../lib/run.ts";
import { task } from "../lib/task.ts";

await task(async () => {
    const wrangler = (...args: string[]) => void run("node_modules/.bin/wrangler", [...args, "--config", "receive-browser-telemetry/wrangler.jsonc"]);
    // The tables first: the new code may need them. The file only adds what is missing.
    await withFreshToken(() => wrangler("d1", "execute", "browser-telemetry", "--remote", "--yes", "--file", "receive-browser-telemetry/schema.sql"));
    wrangler("deploy");
});
