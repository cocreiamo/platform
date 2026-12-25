// The Secrets Store of the account: where a Worker reads a secret that must outlive it, and that no person has to
// enter again when the Worker is made anew. A person enters a secret there, in the Cloudflare dashboard; a job only
// finds the store and asks whether a secret is in it, which tells it the names and never what they hold.
import { run } from "../lib/run.ts";
import { Failure } from "../lib/task.ts";
import { WRANGLER } from "../lib/wrangler.ts";

/** A job asks with its token, a person with the sign-in of wrangler. */
async function ask<Result>(path: string): Promise<{ status: number; result: Result | undefined }> {
    const token = process.env.CLOUDFLARE_API_TOKEN ?? run(WRANGLER, ["auth", "token"], { capture: true }).output.trim().split("\n").at(-1) ?? "";
    const answer = await fetch(`https://api.cloudflare.com/client/v4${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    const { result } = (await answer.json().catch(() => ({}))) as { result?: Result };
    return { status: answer.status, result: answer.ok ? result : undefined };
}

/** The one Secrets Store of the account: Cloudflare gives an account one. */
export async function theStore(account: string): Promise<string> {
    const { status, result } = await ask<{ id: string }[]>(`/accounts/${account}/secrets_store/stores`);
    if (result?.length !== 1) throw new Failure(`Cloudflare answered ${status} with ${result?.length ?? "no"} Secrets Stores, where the account has one`);
    return result[0]!.id;
}

/** Whether the store has a secret of exactly this name. An answer that is not a list is a failure: a store that cannot be read must not look like a secret that is missing. */
export async function storeHolds(account: string, store: string, name: string): Promise<boolean> {
    // The search also finds the names that only contain this one, and what the comments say.
    const { status, result } = await ask<{ name: string; status: string }[]>(`/accounts/${account}/secrets_store/stores/${store}/secrets?${new URLSearchParams({ search: name, per_page: "100" })}`);
    if (!Array.isArray(result)) throw new Failure(`Cloudflare answered ${status} to the list of the secrets of the Secrets Store: the token needs Secrets Store Read, or Write, on the account`);
    return result.some((secret) => secret.name === name && secret.status !== "deleted");
}
