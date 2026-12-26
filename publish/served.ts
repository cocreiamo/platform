// After a publish: does the public address serve the commit that was just published? The publish writes the commit in
// one small file among the built files, which the build did not have to know about, and then asks the address for it.
// A file, not a header: it is part of the version that is served, so it goes back with a rollback, and it needs no
// change to the _headers of the project. Nothing on a page shows it.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Failure } from "../lib/task.ts";

/** Where the commit is written, from the root of the site. Not a name that anybody registered: ours. */
export const VERSION_FILE = ".well-known/version";

/** Writes the commit among the built files. A build that wrote that file itself is refused: one of the two would lie. */
export function writeVersion(built: string, commit: string): void {
    const file = join(built, VERSION_FILE);
    if (existsSync(file)) throw new Failure(`The build wrote ${VERSION_FILE}: the publish writes that file, with the commit, so the build must not`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${commit}\n`);
}

export interface Asking {
    fetch: typeof fetch;
    /** Waits between two questions. */
    wait: (milliseconds: number) => Promise<unknown>;
    /** How many times the address is asked before the answer is taken as final. */
    attempts?: number;
    /** Milliseconds between two questions. */
    pause?: number;
}

/** Asks once. Nothing when the address serves the commit, otherwise what it does, in words for a person. */
async function difference(address: string, commit: string, attempt: number, ask: typeof fetch): Promise<string | undefined> {
    try {
        // Past the caches: an address that no cache has seen, in this run or in one before, and a request that says not
        // to answer from one.
        const answer = await ask(`${address}/${VERSION_FILE}?published=${Date.now()}-${attempt}`, { headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(30_000) });
        if (answer.status === 404) return `it has no /${VERSION_FILE} (404): it serves a version from before this check, or another Worker, or the .assetsignore of the site leaves the file out`;
        if (!answer.ok) return `it answers ${answer.status}`;
        const served = (await answer.text()).trim();
        if (served === commit) return undefined;
        return /^[0-9a-f]{40}$/.test(served) ? `it serves the commit ${served}` : `/${VERSION_FILE} there is not a commit`;
    } catch (error) {
        return `it does not answer: ${(error as Error).message}`;
    }
}

/**
 * Asks the public address which commit it serves, until it is this one. Fails when it is still another after the last
 * question: the publish happened, and the address does not show it.
 */
export async function proveServed(address: string, commit: string, { fetch: ask, wait, attempts = 12, pause = 5000 }: Asking): Promise<void> {
    let last: string | undefined;
    for (let attempt = 1; attempt <= attempts; attempt++) {
        last = await difference(address, commit, attempt, ask);
        if (last === undefined) return console.log(`${address} serves ${commit}`);
        if (attempt < attempts) await wait(pause);
    }
    throw new Failure(
        `The Worker was published with ${commit}, but ${address} does not serve it: ${last}. ` +
        "Nothing was taken back. Look at which Worker the domain points to, and at a cache in front of it; " +
        "to go back to the version before, see \"Going back after a wrong publish\": publish/README.md of cocreiamo/platform",
    );
}
