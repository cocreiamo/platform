// Where a run of the tests keeps what it wrote. A test that fails once and passes when it is run again leaves its
// name in the first output alone; written to the terminal, that output is gone with the second run. So each run
// writes to a file of its own as well, outside the repository: nothing to ignore, nothing to commit by mistake.
import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";

/** How long a file stays. Longer than a failure waits for somebody to look for it; short enough that a machine that runs tests all day keeps a few megabytes. */
export const KEPT_DAYS = 14;

/**
 * The file for one run of the tests of `repository`, which is made by whoever writes to it: in the folder
 * `test-output/<name of the repository>` of `machine`, the temporary folder, named after the instant and the process
 * that asked. The folder is made here, and the files in it that are older than KEPT_DAYS go.
 */
export function newFile(machine: string, repository: string, now: Date, process: number): string {
    const folder = join(machine, "test-output", basename(repository));
    mkdirSync(folder, { recursive: true });
    for (const name of readdirSync(folder)) {
        // Another run may take the same file away at the same moment.
        const written = statSync(join(folder, name), { throwIfNoEntry: false })?.mtimeMs;
        if (written !== undefined && now.getTime() - written > KEPT_DAYS * 86_400_000) rmSync(join(folder, name), { force: true });
    }
    return join(folder, `${now.toISOString().replaceAll(":", "-")}-${process}.txt`);
}
