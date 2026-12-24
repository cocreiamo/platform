// publish-tag-manager.yml calls it, the first time as every other: it names the domains of the Worker at each publish,
// and never writes the container configuration that Tag Manager shows. A person enters that once, in the Secrets
// Store of the account, and the Worker reads it from there when a container starts. Until it is there nothing is
// published, and the failure says which name to create and where.
import { writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { missingConfiguration, secretOf, tagManagerServer, workerSettings } from "./tag-manager.ts";
import { required } from "../../lib/inputs.ts";
import { run } from "../../lib/run.ts";
import { storeHolds, theStore } from "../../lib/secrets-store.ts";
import { Failure, task } from "../../lib/task.ts";

const WRANGLER = "node_modules/.bin/wrangler";

await task(async () => {
    const { DOMAIN, CLOUDFLARE_ACCOUNT_ID } = required(["DOMAIN", "CLOUDFLARE_ACCOUNT_ID"]);
    const { worker, tagging } = tagManagerServer(DOMAIN);
    const store = await theStore(CLOUDFLARE_ACCOUNT_ID);
    // Before the Worker that names it: a Worker is not published with a secret that is not there, and this failure says where to create it.
    if (!(await storeHolds(CLOUDFLARE_ACCOUNT_ID, store, secretOf(worker)))) throw new Failure(missingConfiguration(worker, CLOUDFLARE_ACCOUNT_ID));

    const settings = `services/tag-manager/wrangler.${worker}.jsonc`;
    writeFileSync(settings, JSON.stringify(workerSettings(DOMAIN, store), null, 2));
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
