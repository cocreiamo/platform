import { required } from "../lib/inputs.ts";
import { quote } from "../lib/website-hosting.ts";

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

/** The settings of restic. The broker names the space of this repository; RESTIC_REPOSITORY names another storage. */
export function storageSettings(env: NodeJS.ProcessEnv): Record<string, string> {
    const { WEBSITE_BACKUP_PASSWORD: RESTIC_PASSWORD } = required(["WEBSITE_BACKUP_PASSWORD"], env, "Give the repository access to this secret of the organization");
    if (env.RESTIC_REPOSITORY) return { RESTIC_PASSWORD, RESTIC_REPOSITORY: env.RESTIC_REPOSITORY };
    const r2 = required([
        "CLOUDFLARE_R2_ACCESS_KEY_ID", "CLOUDFLARE_R2_SECRET_ACCESS_KEY", "CLOUDFLARE_R2_SESSION_TOKEN",
        "CLOUDFLARE_R2_ENDPOINT", "CLOUDFLARE_R2_BUCKET", "CLOUDFLARE_R2_PREFIX",
    ], env);
    return {
        RESTIC_PASSWORD,
        RESTIC_REPOSITORY: `s3:${r2.CLOUDFLARE_R2_ENDPOINT}/${r2.CLOUDFLARE_R2_BUCKET}/${r2.CLOUDFLARE_R2_PREFIX.replace(/\/$/, "")}`,
        AWS_ACCESS_KEY_ID: r2.CLOUDFLARE_R2_ACCESS_KEY_ID,
        AWS_SECRET_ACCESS_KEY: r2.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
        AWS_SESSION_TOKEN: r2.CLOUDFLARE_R2_SESSION_TOKEN,
        AWS_DEFAULT_REGION: "auto",
    };
}
