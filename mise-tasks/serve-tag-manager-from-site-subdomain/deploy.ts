#!/usr/bin/env node
//MISE description="Deploy the Tag Manager server of a site and wait until it answers"
//MISE raw=true
// The workflow calls it at every release. The first time a person does, signed in with `wrangler login`, to create
// the Worker, its domains and its secret (the container configuration that Tag Manager shows):
//   DOMAIN=example.com CLOUDFLARE_ACCOUNT_ID=... mise run serve-tag-manager-from-site-subdomain:deploy --create < container-configuration
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { tagManagerServer, workerSettings } from "../../lib/tag-manager-server.ts";
import { Failure, required, run, task } from "../../lib/task.ts";

await task(async () => {
    const { DOMAIN } = required(["DOMAIN", "CLOUDFLARE_ACCOUNT_ID"]);
    const create = process.argv.includes("--create");
    // Read before deploying, so that an empty input never replaces the secret already there.
    const configuration = create ? readFileSync(0, "utf8").trim() : "";
    if (create && !configuration) throw new Failure("--create reads the container configuration from standard input");

    const { worker, tagging } = tagManagerServer(DOMAIN);
    const settings = `serve-tag-manager-from-site-subdomain/wrangler.${worker}.jsonc`;
    writeFileSync(settings, JSON.stringify(workerSettings(DOMAIN, { withDomains: create }), null, 2));
    run("node_modules/.bin/wrangler", ["deploy", "--config", settings]);
    if (create) run("node_modules/.bin/wrangler", ["secret", "put", "CONTAINER_CONFIG", "--config", settings], { input: configuration });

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
