import { join } from "node:path";
import { required } from "../../lib/inputs.ts";
import { run, type RunOptions } from "../../lib/run.ts";
import { Failure } from "../../lib/task.ts";
import { tool } from "../../lib/tool.ts";
import { quote } from "../../lib/website-hosting.ts";

/**
 * The command that writes the whole database. WordPress says how to reach it and mysqldump reads it: `wp db export` starts
 * mysqldump from PHP, which shared hosting often forbids. The password stays out of the arguments, which other users can see.
 */
export const exportDatabase = (path: string): string => [
    `cd ${quote(path)}`,
    ...["DB_HOST", "DB_USER", "DB_PASSWORD", "DB_NAME"].map((name) => `${name}=$(wp config get ${name} --skip-plugins --skip-themes)`),
    // DB_HOST is a host, host:port or host:/path/of/socket.
    'case "$DB_HOST" in *:/*) at="--socket=${DB_HOST#*:}";; *:*) at="--port=${DB_HOST##*:}";; *) at="--host=$DB_HOST";; esac',
    'MYSQL_PWD="$DB_PASSWORD" mysqldump --host="${DB_HOST%%:*}" "$at" --user="$DB_USER" --single-transaction --quick --no-tablespaces --default-character-set=utf8mb4 "$DB_NAME"',
].join(" && ");

/** mysqldump writes this line only when the export is whole. */
export const isWhole = (end: string): boolean => end.trimEnd().split("\n").slice(-5).some((line) => line.startsWith("-- Dump completed"));

/**
 * The storage of the copies of one site. Each month has an archive of its own, named after the minute it began: 2026-12-31T0323.
 *
 * Whose the copies are, the storage says: the broker gives each repository a space under its number, which a rename
 * does not change, and the credentials of a job open no other. So every copy in a storage is of its site, and none
 * is chosen by a name. Learnt on 2026-12-24: copies were written under the name of the repository (the host of
 * restic) and looked for under it, and a repository that got another name no longer saw those made before.
 */
export interface Storage {
    /** The complete archives, the oldest first. One whose first upload was cut short has no copy in it and is not here. */
    archives(): string[];
    /** Runs restic on an archive of the storage, or on one in a folder of this computer. */
    restic(archive: string | { folder: string }, args: string[], options?: RunOptions): ReturnType<typeof run>;
    /** Brings an archive to a folder of this computer. */
    fetch(archive: string, folder: string): void;
    /** Sends what is new in the folder. It never changes or deletes what is stored: the storage refuses that for 30 days. */
    send(folder: string, archive: string): void;
}

/** Opens the space that the broker names for this repository. WEBSITE_BACKUP_FOLDER is a folder to use instead, in the tests. */
export function openStorage(env: NodeJS.ProcessEnv): Storage {
    const { WEBSITE_BACKUP_PASSWORD: RESTIC_PASSWORD } = required(["WEBSITE_BACKUP_PASSWORD"], env, "Give the repository access to this secret of the organization");
    const { resticAt, rcloneAt, settings } = env.WEBSITE_BACKUP_FOLDER
        ? { resticAt: env.WEBSITE_BACKUP_FOLDER, rcloneAt: env.WEBSITE_BACKUP_FOLDER, settings: {} }
        : r2(env);
    // restic and rclone are tools of the platform, at the version and with the checksums of its mise.lock.
    const programs = { rclone: tool("rclone"), restic: tool("restic") };
    const rclone = (args: string[], options: RunOptions = {}) => run(programs.rclone, args, { env: { RCLONE_CONFIG: "/dev/null", ...settings }, ...options });
    return {
        archives() {
            // With the last slash rclone does not look for a file with the name of the space, which is outside of it and refused.
            // 3: the folder does not exist yet.
            const { output } = rclone(["lsf", "--recursive", "--files-only", "--include", "/*/snapshots/*", `${rcloneAt}/`], { capture: true, accept: [0, 3] });
            return [...new Set(output.split("\n").map((path) => path.split("/")[0] ?? ""))].filter((name) => /^\d{4}-\d{2}-\d{2}T\d{4}$/.test(name)).sort();
        },
        restic(archive, args, options = {}) {
            const at = typeof archive === "string" ? `${resticAt}/${archive}` : archive.folder;
            // In the storage a lock would be one more file that nobody can delete.
            return run(programs.restic, [...args, ...(typeof archive === "string" ? ["--no-lock"] : [])], { env: { RESTIC_PASSWORD, RESTIC_REPOSITORY: at, ...settings }, ...options });
        },
        fetch(archive, folder) {
            rclone(["copy", `${rcloneAt}/${archive}/`, folder]);
        },
        send(folder, archive) {
            const copy = (...but: string[]) => rclone(["copy", "--ignore-existing", ...["/locks/**", ...but].flatMap((path) => ["--exclude", path]), folder, `${rcloneAt}/${archive}/`]);
            // The list of the copies goes last: a copy is there only when all its content is.
            copy("/snapshots/**");
            copy();
        },
    };
}

function r2(env: NodeJS.ProcessEnv): { resticAt: string; rcloneAt: string; settings: Record<string, string> } {
    const given = required([
        "CLOUDFLARE_R2_ACCESS_KEY_ID", "CLOUDFLARE_R2_SECRET_ACCESS_KEY", "CLOUDFLARE_R2_SESSION_TOKEN",
        "CLOUDFLARE_R2_ENDPOINT", "CLOUDFLARE_R2_BUCKET", "CLOUDFLARE_R2_PREFIX",
    ], env);
    const space = `${given.CLOUDFLARE_R2_BUCKET}/${given.CLOUDFLARE_R2_PREFIX.replace(/\/$/, "")}`;
    return {
        resticAt: `s3:${given.CLOUDFLARE_R2_ENDPOINT}/${space}`,
        rcloneAt: `storage:${space}`,
        settings: {
            AWS_ACCESS_KEY_ID: given.CLOUDFLARE_R2_ACCESS_KEY_ID,
            AWS_SECRET_ACCESS_KEY: given.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
            AWS_SESSION_TOKEN: given.CLOUDFLARE_R2_SESSION_TOKEN,
            AWS_DEFAULT_REGION: "auto",
            RCLONE_CONFIG_STORAGE_TYPE: "s3",
            RCLONE_CONFIG_STORAGE_PROVIDER: "Cloudflare",
            RCLONE_CONFIG_STORAGE_ENV_AUTH: "true",
            RCLONE_CONFIG_STORAGE_ENDPOINT: given.CLOUDFLARE_R2_ENDPOINT,
            RCLONE_CONFIG_STORAGE_REGION: "auto",
            RCLONE_CONFIG_STORAGE_NO_CHECK_BUCKET: "true",
        },
    };
}

/**
 * Writes the copy of a day, or the latest one, in a folder: wordpress-database.sql, and the site in files/ without the paths in `but`.
 * Every copy of the storage counts, under whatever name the repository had when it was made.
 */
export function readCopy(storage: Storage, day: string, folder: string, but: string[] = []): void {
    if (day !== "latest" && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Failure("Write the day as 2026-12-31, or latest");
    const archives = storage.archives();
    const archive = archives.filter((name) => day === "latest" || name.startsWith(day.slice(0, 7))).at(-1);
    if (!archive) throw new Failure(`No copy for ${day}. Months with copies: ${archives.map((name) => name.slice(0, 7)).join(", ") || "none"}`);
    const list = JSON.parse(storage.restic(archive, ["snapshots", "--json"], { capture: true }).output) as { id: string; time: string; tags: string[] }[];
    for (const [tag, target] of [["database", folder], ["files", join(folder, "files")]] as const) {
        const last = list.filter((each) => each.tags.includes(tag) && (day === "latest" || each.time.startsWith(day))).sort((a, b) => a.time.localeCompare(b.time)).at(-1);
        if (!last) throw new Failure(`No copy of the ${tag} for ${day}. Days with a copy: ${[...new Set(list.map((each) => each.time.slice(0, 10)))].join(", ")}`);
        storage.restic(archive, ["restore", last.id, "--target", target, ...but.flatMap((path) => ["--exclude", path])]);
    }
}
