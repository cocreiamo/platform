// The one way to wait for something that another program does: ask until it is there, and fail when it never comes.
// A loop that tries a number of times and goes on whatever happened hides the cause: what fails is then the step
// after it, with an error about something else (provide/state-bucket.test.ts did so until 2026-12-26).
import { setTimeout as sleep } from "node:timers/promises";

export interface Patience {
    /** How long to wait in all. */
    seconds: number;
    /** How long between two questions, in milliseconds. */
    pause?: number;
    /** What the failure shows after its first line: what there was in place of the answer, such as the log of the program. */
    instead?: () => string | Promise<string>;
}

/** Asks until the answer is there, and gives it. After `seconds` it throws: what was waited for, and what there was instead. */
export async function until<T>(what: string, ask: () => T | Promise<T>, { seconds, pause = 100, instead }: Patience): Promise<NonNullable<T>> {
    for (const deadline = Date.now() + seconds * 1000; ; await sleep(pause)) {
        const answer = await ask();
        if (answer) return answer;
        if (Date.now() >= deadline) break;
    }
    const more = instead === undefined ? "" : `\n${await instead()}`;
    throw new Error(`After ${seconds} seconds: ${what}${more}`);
}
