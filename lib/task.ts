// How every task ends: well, or with one line that says what to correct.
/** A failure to explain to the reader, not a bug: it is shown without a stack. */
export class Failure extends Error {}

/** Runs the task. A failure becomes one line, which GitHub shows on the run. */
export async function task(body: () => void | Promise<void>): Promise<void> {
    try {
        await body();
    } catch (error) {
        const text = (error instanceof Failure ? error.message : (error as Error).stack) ?? "";
        // GitHub reads one line: %0A is a new line inside it.
        console.error(process.env.GITHUB_ACTIONS ? `::error::${text.replaceAll("%", "%25").replaceAll("\n", "%0A")}` : text);
        process.exitCode = 1;
    }
}
