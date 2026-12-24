// The workflow calls it at every release. The first time a person does, signed in with `wrangler login`, to give the
// Worker its domains and to put in the Secrets Store of the account the container configuration that Tag Manager shows:
//   DOMAIN=example.com CLOUDFLARE_ACCOUNT_ID=... mise run services:tag-manager:publish --create < container-configuration
// The Worker reads the configuration from the store when a container starts: it is not kept on the Worker.
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { secretOf, tagManagerServer, workerSettings } from "./tag-manager.ts";
import { required } from "../../lib/inputs.ts";
import { run } from "../../lib/run.ts";
import { theStore } from "../../lib/secrets-store.ts";
import { Failure, task } from "../../lib/task.ts";

const WRANGLER = "node_modules/.bin/wrangler";

await task(async () => {
    const { DOMAIN, CLOUDFLARE_ACCOUNT_ID } = required(["DOMAIN", "CLOUDFLARE_ACCOUNT_ID"]);
    const create = process.argv.includes("--create");
    // Read before deploying, so that an empty input never replaces the secret already there.
    const configuration = create ? readFileSync(0, "utf8").trim() : "";
    if (create && !configuration) throw new Failure("--create reads the container configuration from standard input");
    const store = await theStore(CLOUDFLARE_ACCOUNT_ID);

    const { worker, tagging } = tagManagerServer(DOMAIN);
    const settings = `services/tag-manager/wrangler.${worker}.jsonc`;
    writeFileSync(settings, JSON.stringify(workerSettings(DOMAIN, { withDomains: create, store }), null, 2));
    // Before the Worker that names it: a Worker is not published with a secret that is not there.
    if (create) run(WRANGLER, ["secrets-store", "secret", "create", store, "--name", secretOf(worker), "--scopes", "workers", "--remote"], { input: configuration });
    run(WRANGLER, ["deploy", "--config", settings]);

    let last = "";
    for (let attempt = 0; attempt < 9; attempt++) {
        if (attempt > 0) await wait(Math.min(2 ** attempt, 30) * 1000);
        try {
            const answer = await fetch(`https://${tagging}/healthz`, { signal: AbortSignal.timeout(30_000) });
            if (answer.ok) return console.log(`https://${tagging} answers`);
            last = `it answered ${answer.status}`;
        } catch (error) {
            last = (error as Error).message;
        }
    }
    throw new Failure(`https://${tagging}/healthz: ${last}`);
});
