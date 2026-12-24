import { Failure } from "../../lib/task.ts";

/** The names that follow from the domain of the site. */
export function tagManagerServer(domain: string) {
    if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(domain)) throw new Failure(`'${domain}' is not a domain such as example.com`);
    return { worker: `tag-manager-${domain.split(".")[0]}`, tagging: `tags.${domain}`, preview: `tags-preview.${domain}` };
}

/** The name, in the Secrets Store of the account, of the container configuration that Tag Manager shows for this site. */
export const secretOf = (worker: string): string => `${worker}-container-configuration`;

/**
 * The settings of the Worker. The domains are named only when a person creates them: the token of the workflow cannot.
 * The container configuration is not a secret of the Worker, which would go with it: the Worker reads it from the store.
 */
export function workerSettings(domain: string, { withDomains, store }: { withDomains: boolean; store: string }) {
    const { worker, tagging, preview } = tagManagerServer(domain);
    const container = (name: string) => ({ class_name: name, scheduling_policy: "durable_object", images: { base: { dockerfile: "./Dockerfile" } } });
    return {
        name: worker,
        main: "src/index.ts",
        compatibility_date: "2026-12-15",
        observability: { enabled: true },
        workers_dev: true,
        ...(withDomains ? { routes: [tagging, preview].map((pattern) => ({ pattern, custom_domain: true })) } : {}),
        vars: { PREVIEW_HOSTNAME: preview, IDLE_SECONDS_BEFORE_SLEEP: "3" },
        secrets_store_secrets: [{ binding: "CONTAINER_CONFIGURATION", store_id: store, secret_name: secretOf(worker) }],
        containers: [container("TaggingServer"), container("PreviewServer")],
        durable_objects: { bindings: [{ name: "TAGGING", class_name: "TaggingServer" }, { name: "PREVIEW", class_name: "PreviewServer" }] },
        exports: { TaggingServer: { type: "durable-object", storage: "sqlite" }, PreviewServer: { type: "durable-object", storage: "sqlite" } },
    };
}
