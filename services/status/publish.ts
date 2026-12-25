import { readFileSync, statSync, writeFileSync } from "node:fs";
import { withFreshToken } from "../fresh-token.ts";
import { required } from "../../lib/inputs.ts";
import { run } from "../../lib/run.ts";
import { theStore } from "../secrets-store.ts";
import { Failure, task } from "../../lib/task.ts";
import { WRANGLER } from "../../lib/wrangler.ts";
import { BUILT, ENTRY } from "./built.ts";
import { checkerSettings } from "./checker.ts";

await task(async () => {
    const { COMMIT, CLOUDFLARE_ACCOUNT_ID } = required(["COMMIT", "CLOUDFLARE_ACCOUNT_ID"]);
    for (const file of Object.values(ENTRY)) {
        if (!statSync(`${BUILT}/${file}`, { throwIfNoEntry: false })?.size) throw new Failure(`${BUILT} has no ${file}: \`mise run services:status:build\` writes it`);
    }
    // The server code sits beside the public files and must not be served as one of them.
    writeFileSync(`${BUILT}/page/.assetsignore`, "_worker.js\n_routes.json\n");
    // The checker names the store of the account, which is not written in this repository.
    const WITH_STORE = "services/status/checker.with-store.wrangler.json";
    writeFileSync(WITH_STORE, JSON.stringify(checkerSettings(readFileSync("services/status/checker.wrangler.jsonc", "utf8"), await theStore(CLOUDFLARE_ACCOUNT_ID)), null, 2));
    const config = { checker: WITH_STORE, page: "services/status/page.wrangler.jsonc" };
    const deploy = (worker: keyof typeof config) => void run(WRANGLER, ["deploy", "--config", config[worker], "--message", COMMIT]);
    // The checker first: it writes what the page reads.
    await withFreshToken(() => deploy("checker"));
    deploy("page");
});
