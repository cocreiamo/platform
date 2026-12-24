// What the checker reads from the Secrets Store of the account, and how its settings name it.

/** The address the alerts are sent to: a secret, because it holds its key. */
export const ALERT = { binding: "ALERT_ADDRESS", secret: "status-page-checker-alert-webhook" } as const;

/** The settings in checker.wrangler.jsonc, with the secret of the store added: the store is of the account, not of this repository. */
export function checkerSettings(jsonc: string, store: string): Record<string, unknown> {
    // The file has comments on lines of their own, and nothing else that JSON lacks.
    const settings = JSON.parse(jsonc.replace(/^\s*\/\/.*$/gm, "")) as Record<string, unknown>;
    return { ...settings, secrets_store_secrets: [{ binding: ALERT.binding, store_id: store, secret_name: ALERT.secret }] };
}
