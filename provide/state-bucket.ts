// The bucket of the states, reached in the two ways there are: by the job of provide.yml with the credential that the
// broker gives it, which opens the states of its repository alone, and by a person with the sign-in of wrangler, which
// opens them all. state.ts decides what is read, written and deleted, the same for both.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { required } from "../lib/inputs.ts";
import { run } from "../lib/run.ts";
import { Failure } from "../lib/task.ts";
import { WRANGLER } from "../lib/wrangler.ts";
import { BUCKET, type Storage } from "./state.ts";

/** With the S3 credential of the job, under the names that cloudflare-sts gives them. `folder` holds the state while it travels. */
export function withTheCredentialOfTheJob(env: NodeJS.ProcessEnv, folder: string): Storage {
    const given = required(["CLOUDFLARE_R2_ACCESS_KEY_ID", "CLOUDFLARE_R2_SECRET_ACCESS_KEY", "CLOUDFLARE_R2_SESSION_TOKEN", "CLOUDFLARE_R2_ENDPOINT"], env, "The job has no credential for the states");
    const settings = {
        RCLONE_CONFIG: "/dev/null",
        AWS_ACCESS_KEY_ID: given.CLOUDFLARE_R2_ACCESS_KEY_ID,
        AWS_SECRET_ACCESS_KEY: given.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
        AWS_SESSION_TOKEN: given.CLOUDFLARE_R2_SESSION_TOKEN,
        RCLONE_CONFIG_STATES_TYPE: "s3",
        RCLONE_CONFIG_STATES_PROVIDER: "Cloudflare",
        RCLONE_CONFIG_STATES_ENV_AUTH: "true",
        RCLONE_CONFIG_STATES_ENDPOINT: given.CLOUDFLARE_R2_ENDPOINT,
        RCLONE_CONFIG_STATES_REGION: "auto",
        // The credential opens a folder of the bucket, not the bucket: asking for the bucket would be refused.
        RCLONE_CONFIG_STATES_NO_CHECK_BUCKET: "true",
    };
    const rclone = (...args: string[]) => void run("rclone", args, { env: settings });
    const at = (key: string) => `states:${BUCKET}/${key}`;
    const file = join(folder, "state");
    return {
        read: (key) => {
            rmSync(file, { force: true });
            // rclone ends well, and writes no file, for an object that is not there; refused, it fails (seen with 1.76.1).
            rclone("copyto", at(key), file);
            return existsSync(file) ? readFileSync(file) : undefined;
        },
        write: (key, bytes) => {
            writeFileSync(file, bytes);
            // Sent whatever is there: rclone would otherwise leave a file of the same size and time as it is.
            rclone("copyto", "--ignore-times", file, at(key));
        },
        remove: (key) => rclone("deletefile", at(key)),
    };
}

/** What wrangler writes for an object that is not there, which is an answer and not a failure. */
const MISSING = "The specified key does not exist";

/** With `wrangler login`. The options go to wrangler: `--local --persist-to <folder>` tries it on a bucket of this computer. */
export function withTheSignInOfAPerson(options: string[], folder: string): Storage {
    const where = options.includes("--local") ? options : ["--remote", ...options];
    const wrangler = (verb: string, key: string, ...more: string[]): { status: number; output: string } => {
        const result = spawnSync(WRANGLER, ["r2", "object", verb, `${BUCKET}/${key}`, ...more, ...where], {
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
    return {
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
}
