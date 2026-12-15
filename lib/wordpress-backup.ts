import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Failure, required, run, type RunOptions } from "./task.ts";

/** Quotes a value for the shell of the server: ssh has no other way to pass it. */
export const quote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

export interface Server { host: string; port: string; user: string; path: string }

/** Reads where the site lives, written as ssh://user@host:port/folder/of/wordpress. */
export function readAddress(address: string): Server {
    const url = URL.canParse(address) ? new URL(address) : undefined;
    const [user, host, path] = [url?.username, url?.hostname, url?.pathname.replace(/\/+$/, "")].map((part) => decodeURIComponent(part ?? ""));
    if (url?.protocol !== "ssh:" || !user || !host || !path || url.password) throw new Failure("Write the address of the site as ssh://user@host:port/folder/of/wordpress");
    if (/\s/.test(user + host)) throw new Failure("The user and the host hold no spaces or line breaks");
    return { host, port: url.port || "22", user, path };
}

/** The settings of ssh: only this server, only this key, only the host key known in advance. */
export function sshSettings(folder: string, { host, port, user }: Server): string {
    return [
        "Host wordpress",
        `  HostName ${host}`,
        `  Port ${port}`,
        `  User ${user}`,
        `  IdentityFile ${join(folder, "key")}`,
        "  IdentitiesOnly yes",
        "  BatchMode yes",
        "  HostKeyAlias wordpress",
        `  UserKnownHostsFile ${join(folder, "known_hosts")}`,
        "  StrictHostKeyChecking yes",
        "  ServerAliveInterval 30",
        "",
    ].join("\n");
}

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

export interface Site {
    name: string;
    server: Server;
    /** A folder only this user can read. It always has the same path: restic looks there for the files it already stored. */
    folder: string;
    sshSettings: string;
    storage: Record<string, string>;
    restic(args: string[], options?: RunOptions): ReturnType<typeof run>;
}

/** Prepares the connection to the site and to its copies, and removes every trace at the end. */
export async function withSite(body: (site: Site) => Promise<void>): Promise<void> {
    const given = required(["WEBSITE_ADDRESS", "WEBSITE_HOST_KEY", "GITHUB_REPOSITORY"]);
    const { WEBSITE_HOSTING_SSH_KEY } = required(["WEBSITE_HOSTING_SSH_KEY"], process.env, "Give the repository access to this secret of the organization");
    const storage = storageSettings(process.env);
    const server = readAddress(given.WEBSITE_ADDRESS);
    const folder = join(process.env.RUNNER_TEMP ?? tmpdir(), "wordpress-backup");
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { mode: 0o700 });
    try {
        const settings = join(folder, "ssh-settings");
        writeFileSync(join(folder, "key"), `${WEBSITE_HOSTING_SSH_KEY.trim()}\n`, { mode: 0o600 });
        writeFileSync(join(folder, "known_hosts"), `wordpress ${given.WEBSITE_HOST_KEY.trim()}\n`, { mode: 0o600 });
        writeFileSync(settings, sshSettings(folder, server), { mode: 0o600 });
        await body({
            name: given.GITHUB_REPOSITORY.split("/").at(-1) ?? "",
            server,
            folder,
            sshSettings: settings,
            storage,
            restic: (args, options = {}) => run("restic", args, { env: storage, ...options }),
        });
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}

/** One step of the log, which GitHub shows closed. */
export async function step(title: string, body: () => void | Promise<void>): Promise<void> {
    console.log(`::group::${title}`);
    try {
        await body();
    } finally {
        console.log("::endgroup::");
    }
}
