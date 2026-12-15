#!/usr/bin/env node
//MISE description="Store an encrypted copy of a WordPress site and read it back (called by the workflow)"
import { spawn } from "node:child_process";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { Failure, required, run, task } from "../lib/task.ts";
import { exportDatabase, isWhole, step, withSite } from "../lib/wordpress-backup.ts";

/** The last characters a program writes, however much it writes. */
async function endOf(program: string, args: string[], env: NodeJS.ProcessEnv): Promise<string> {
    const child = spawn(program, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "inherit"] });
    const ended = new Promise<number | null>((resolve, reject) => child.on("close", resolve).on("error", reject));
    let end = "";
    for await (const part of child.stdout.setEncoding("utf8")) end = (end + part).slice(-4096);
    if ((await ended) !== 0) throw new Failure(`${program} ${args[0]} failed`);
    return end;
}

await task(() => withSite(async ({ name, server, folder, sshSettings, storage, restic }) => {
    const { KEEP_DAILY, KEEP_MONTHLY } = required(["KEEP_DAILY", "KEEP_MONTHLY"]);
    const files = join(folder, "files");
    mkdirSync(files);

    await step("Open the encrypted repository, or create it the first time", () => {
        // 10: the repository does not exist.
        if (restic(["cat", "config"], { capture: true, accept: [0, 10] }).status === 10) restic(["init"]);
    });
    await step("Store the database", () => {
        // restic stores nothing when the export fails.
        restic(["backup", "--host", name, "--tag", "database", "--stdin-filename", "wordpress-database.sql",
            "--stdin-from-command", "--", "ssh", "-F", sshSettings, "wordpress", exportDatabase(server.path)]);
    });
    await step("Store the files", () => {
        // 24: a file was deleted while it was read, which a live site does.
        run("rsync", ["--archive", "--compress", "--no-owner", "--no-group",
            "--exclude=/wp-content/cache/", "--exclude=/wp-content/litespeed/", "--exclude=/wp-content/upgrade/",
            `--rsh=ssh -F ${sshSettings}`, `wordpress:${server.path}/`, `${files}/`], { accept: [0, 24] });
        if (!statSync(join(files, "wp-config.php"), { throwIfNoEntry: false })) throw new Failure("The folder of the address holds no wp-config.php");
        restic(["backup", "--host", name, "--tag", "files", "--ignore-inode", "--ignore-ctime", "."], { cwd: files });
    });
    await step("Read the copies back", async () => {
        if (!isWhole(await endOf("restic", ["dump", "--host", name, "--tag", "database", "latest", "wordpress-database.sql"], storage))) {
            throw new Failure("The stored database is not complete");
        }
        restic(["check", "--read-data-subset=5%"]);
    });
    await step("Remove the copies that are too old", () => {
        restic(["forget", "--host", name, "--group-by", "host,tags", "--prune", "--keep-daily", KEEP_DAILY, "--keep-monthly", KEEP_MONTHLY]);
    });
}));
