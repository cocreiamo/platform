// How every task ends: well, or with one line that says what to correct.
/** A failure to explain to the reader, not a bug: it is shown without a stack. */
export class Failure extends Error {}

/** Runs the task. A failure becomes one line, which GitHub shows on the run. */
export async function task(body: () => void | Promise<void>): Promise<void> {
    try {
        await body();
    } catch (error) {
        console.error(`${process.env.GITHUB_ACTIONS ? "::error::" : ""}${error instanceof Failure ? error.message : (error as Error).stack}`);
        process.exitCode = 1;
    }
}
