// Gives the state of one component of one repository another name, after the component was renamed here:
//
//   mise run provide:move-state cocreiamo/rossi-www telemetry vitals
//
// A person runs it, signed in with `gh auth login` and `wrangler login`, once for each repository that has the
// component, before the first plan with the new name. What follows the three names goes to wrangler:
// `--local --persist-to <folder>` tries it on a bucket of this computer.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../lib/run.ts";
import { Failure, task } from "../lib/task.ts";
import { BUCKET, moveState, type Storage } from "./state.ts";

/** What wrangler writes for an object that is not there, which is an answer and not a failure. */
const MISSING = "The specified key does not exist";

await task(() => {
    const [repository, from, to, ...options] = process.argv.slice(2);
    if (!repository || !from || !to) throw new Failure("Name the repository, the old name of the component and the new one: mise run provide:move-state cocreiamo/rossi-www telemetry vitals");
    // The states are kept under the number of the repository: a name can be taken by others, a number cannot.
    const id = /^\d+$/.test(repository) ? repository : run("gh", ["api", `repos/${repository}`, "--jq", ".id"], { capture: true }).output.trim();
    const where = options.includes("--local") ? options : ["--remote", ...options];
    const folder = mkdtempSync(join(tmpdir(), "state-"));
    const wrangler = (verb: string, key: string, ...more: string[]): { status: number; output: string } => {
        const result = spawnSync("node_modules/.bin/wrangler", ["r2", "object", verb, `${BUCKET}/${key}`, ...more, ...where], {
            encoding: "utf8",
            env: { ...process.env, WRANGLER_HIDE_BANNER: "true", WRANGLER_SEND_METRICS: "false" },
        });
        if (result.error) throw new Failure(`wrangler did not start: ${result.error.message}`);
        return { status: result.status ?? 1, output: `${result.stdout}${result.stderr}` };
    };
    const done = (what: string, { status, output }: { status: number; output: string }): void => {
        if (status !== 0) throw new Failure(`Cannot ${what}:\n${output.trim()}`);
    };
    const file = join(folder, "state");
    const storage: Storage = {
        read: (key) => {
            rmSync(file, { force: true });
            const answer = wrangler("get", key, "--file", file);
            if (answer.status !== 0 && answer.output.includes(MISSING)) return undefined;
            done(`read ${key}`, answer);
            return readFileSync(file);
        },
        write: (key, bytes) => {
            writeFileSync(file, bytes);
            done(`write ${key}`, wrangler("put", key, "--file", file));
        },
        remove: (key) => done(`delete ${key}`, wrangler("delete", key)),
    };
    try {
        console.log(moveState(storage, id, from, to));
    } finally {
        rmSync(folder, { recursive: true });
    }
});
