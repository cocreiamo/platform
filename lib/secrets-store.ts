// The Secrets Store of the account: where a Worker reads a secret that must outlive it, and that no person has to
// enter again when the Worker is made anew.
import { run } from "./run.ts";
import { Failure } from "./task.ts";

/** The one Secrets Store of the account: Cloudflare gives an account one. A job asks with its token, a person with the sign-in of wrangler. */
export async function theStore(account: string): Promise<string> {
    const token = process.env.CLOUDFLARE_API_TOKEN ?? run("node_modules/.bin/wrangler", ["auth", "token"], { capture: true }).output.trim().split("\n").at(-1) ?? "";
    const answer = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/secrets_store/stores`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    const { result } = (await answer.json()) as { result?: { id: string }[] };
    if (!answer.ok || result?.length !== 1) throw new Failure(`Cloudflare answered ${answer.status} with ${result?.length ?? "no"} Secrets Stores, where the account has one`);
    return result[0]!.id;
}
