import { Failure } from "../../lib/task.ts";

/** The names that follow from the domain of the site. */
export function tagManagerServer(domain: string) {
    if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(domain)) throw new Failure(`'${domain}' is not a domain such as example.com`);
    return { worker: `tag-manager-${domain.split(".")[0]}`, tagging: `tags.${domain}`, preview: `tags-preview.${domain}` };
}

/** The name, in the Secrets Store of the account, of the container configuration that Tag Manager shows for this site. */
export const secretOf = (worker: string): string => `${worker}-container-configuration`;

/** What the person who reads a failed publish must do, once for each site: no job can, because no job is given what the secret holds. */
export const missingConfiguration = (worker: string, account: string): string =>
    `The Secrets Store of the Cloudflare account ${account} has no secret named ${secretOf(worker)}, which ${worker} reads when it starts. ` +
    `A person creates it, once: in the Cloudflare dashboard of that account, on the page Secrets Store, with Create secret, the name ${secretOf(worker)}, the scope Workers and, ` +
    "as its value, the container configuration that Tag Manager shows for the server container. Then run this again: nothing was published";

/**
 * The settings of the Worker. The domains are named at every publish, so that the first one is like the others and
 * needs nobody at a computer. Away from a terminal, wrangler also takes a hostname from the DNS record or the Worker
 * that had it, without asking (read in wrangler 4.173.1): tags and tags-preview of a site are for this Worker alone.
 * The container configuration is not a secret of the Worker, which would go with it: the Worker reads it from the store.
 */
export function workerSettings(domain: string, store: string) {
    const { worker, tagging, preview } = tagManagerServer(domain);
    const container = (name: string) => ({ class_name: name, scheduling_policy: "durable_object", images: { base: { dockerfile: "./Dockerfile" } } });
    return {
        name: worker,
        main: "src/index.ts",
        compatibility_date: "2026-12-15",
        observability: { enabled: true },
        workers_dev: true,
        routes: [tagging, preview].map((pattern) => ({ pattern, custom_domain: true })),
        vars: { PREVIEW_HOSTNAME: preview, IDLE_SECONDS_BEFORE_SLEEP: "3" },
        secrets_store_secrets: [{ binding: "CONTAINER_CONFIGURATION", store_id: store, secret_name: secretOf(worker) }],
        containers: [container("TaggingServer"), container("PreviewServer")],
        durable_objects: { bindings: [{ name: "TAGGING", class_name: "TaggingServer" }, { name: "PREVIEW", class_name: "PreviewServer" }] },
        exports: { TaggingServer: { type: "durable-object", storage: "sqlite" }, PreviewServer: { type: "durable-object", storage: "sqlite" } },
    };
}
