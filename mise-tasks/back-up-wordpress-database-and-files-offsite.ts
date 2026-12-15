#!/usr/bin/env node
//MISE description="Store an encrypted copy of a WordPress site and read it back (called by the workflow)"
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Failure, required, run, task } from "../lib/task.ts";
import { exportDatabase, isWhole, sshSettings } from "../lib/wordpress-backup.ts";

const SECRETS = [
    "WORDPRESS_SSH_HOST", "WORDPRESS_SSH_PORT", "WORDPRESS_SSH_USER", "WORDPRESS_SSH_PRIVATE_KEY", "WORDPRESS_SSH_KNOWN_HOSTS", "WORDPRESS_PATH",
    "BACKUP_REPOSITORY", "BACKUP_PASSWORD", "BACKUP_ACCESS_KEY_ID", "BACKUP_SECRET_ACCESS_KEY",
] as const;

async function step(title: string, body: () => void | Promise<void>): Promise<void> {
    console.log(`::group::${title}`);
    try {
        await body();
    } finally {
        console.log("::endgroup::");
    }
}

/** The last characters a program writes, however much it writes. */
async function endOf(program: string, args: string[], env: NodeJS.ProcessEnv): Promise<string> {
    const child = spawn(program, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "inherit"] });
    const ended = new Promise<number | null>((resolve, reject) => child.on("close", resolve).on("error", reject));
    let end = "";
    for await (const part of child.stdout.setEncoding("utf8")) end = (end + part).slice(-4096);
    if ((await ended) !== 0) throw new Failure(`${program} ${args[0]} failed`);
    return end;
}

await task(async () => {
    const { SITE, KEEP_DAILY, KEEP_MONTHLY } = required(["SITE", "KEEP_DAILY", "KEEP_MONTHLY"]);
    const secret = required(SECRETS, process.env, `Add these secrets to the Environment '${process.env.ENVIRONMENT ?? "production"}' of this repository`);
    const storage = {
        RESTIC_REPOSITORY: secret.BACKUP_REPOSITORY,
        RESTIC_PASSWORD: secret.BACKUP_PASSWORD,
        AWS_ACCESS_KEY_ID: secret.BACKUP_ACCESS_KEY_ID,
        AWS_SECRET_ACCESS_KEY: secret.BACKUP_SECRET_ACCESS_KEY,
    };
    const restic = (args: string[], options = {}) => run("restic", args, { env: storage, ...options });

    // Always the same path: restic looks there for the files it already stored. Only this user can read it.
    const folder = join(process.env.RUNNER_TEMP ?? tmpdir(), "wordpress-backup");
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { mode: 0o700 });
    try {
        const settings = join(folder, "ssh-settings");
        const files = join(folder, "files");
        mkdirSync(files);
        writeFileSync(join(folder, "key"), `${secret.WORDPRESS_SSH_PRIVATE_KEY}\n`, { mode: 0o600 });
        writeFileSync(join(folder, "known_hosts"), `${secret.WORDPRESS_SSH_KNOWN_HOSTS}\n`, { mode: 0o600 });
        writeFileSync(settings, sshSettings(folder, { host: secret.WORDPRESS_SSH_HOST, port: secret.WORDPRESS_SSH_PORT, user: secret.WORDPRESS_SSH_USER }), { mode: 0o600 });

        await step("Open the encrypted repository, or create it the first time", () => {
            // 10: the repository does not exist.
            if (restic(["cat", "config"], { capture: true, accept: [0, 10] }).status === 10) restic(["init"]);
        });
        await step("Store the database", () => {
            // restic stores nothing when the export fails.
            restic(["backup", "--host", SITE, "--tag", "database", "--stdin-filename", "wordpress-database.sql",
                "--stdin-from-command", "--", "ssh", "-F", settings, "wordpress", exportDatabase(secret.WORDPRESS_PATH)]);
        });
        await step("Store the files", () => {
            // 24: a file was deleted while it was read, which a live site does.
            run("rsync", ["--archive", "--compress", "--no-owner", "--no-group",
                "--exclude=/wp-content/cache/", "--exclude=/wp-content/litespeed/", "--exclude=/wp-content/upgrade/",
                `--rsh=ssh -F ${settings}`, `wordpress:${secret.WORDPRESS_PATH}/`, `${files}/`], { accept: [0, 24] });
            if (!statSync(join(files, "wp-config.php"), { throwIfNoEntry: false })) throw new Failure("WORDPRESS_PATH holds no wp-config.php");
            restic(["backup", "--host", SITE, "--tag", "files", "--ignore-inode", "--ignore-ctime", "."], { cwd: files });
        });
        await step("Read the copies back", async () => {
            if (!isWhole(await endOf("restic", ["dump", "--host", SITE, "--tag", "database", "latest", "wordpress-database.sql"], storage))) {
                throw new Failure("The stored database is not complete");
            }
            restic(["check", "--read-data-subset=5%"]);
        });
        await step("Remove the copies that are too old", () => {
            restic(["forget", "--host", SITE, "--group-by", "host,tags", "--prune", "--keep-daily", KEEP_DAILY, "--keep-monthly", KEEP_MONTHLY]);
        });
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
});
