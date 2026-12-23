import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { required } from "../../lib/inputs.ts";
import { task } from "../../lib/task.ts";
import { readersOf, share } from "./share.ts";

await task(async () => {
    const { CLIENTS, OPERATORS, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN } = required(["CLIENTS", "OPERATORS", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"]);
    const files = readdirSync(CLIENTS).filter((file) => file.endsWith(".yaml"));
    const clients = Object.fromEntries(files.map((file) => [file.slice(0, -".yaml".length), readFileSync(join(CLIENTS, file), "utf8")]));
    const readers = readersOf(clients, readFileSync(OPERATORS, "utf8"));
    await share(readers, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN);
    // Numbers only: who they are does not belong in a log.
    console.log(`${new Set(readers.map(({ email }) => email)).size} people may see the telemetry`);
});
