import { withFreshToken } from "../fresh-token.ts";
import { run } from "../../lib/run.ts";
import { task } from "../../lib/task.ts";
import { WRANGLER } from "../../lib/wrangler.ts";

await task(async () => {
    const wrangler = (...args: string[]) => void run(WRANGLER, [...args, "--config", "services/vitals/wrangler.jsonc"]);
    // The tables first: the new code may need them. The file only adds what is missing.
    await withFreshToken(() => wrangler("d1", "execute", "vitals", "--remote", "--yes", "--file", "services/vitals/schema.sql"));
    wrangler("deploy");
});
