import { setTimeout as sleep } from "node:timers/promises";
import { Failure } from "../lib/task.ts";

/** Cloudflare takes a few seconds to honor a new token. Runs the first command that uses it, which must be safe to repeat, until it succeeds. */
export async function withFreshToken(command: () => void, attempts = 5, pause = 3000): Promise<void> {
    try {
        command();
    } catch (error) {
        if (!(error instanceof Failure) || attempts <= 1) throw error;
        console.log(`Trying again in ${pause / 1000} seconds: the token may be too new`);
        await sleep(pause);
        await withFreshToken(command, attempts - 1, pause);
    }
}
