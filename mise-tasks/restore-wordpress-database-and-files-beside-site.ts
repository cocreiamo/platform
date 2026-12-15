#!/usr/bin/env node
//MISE description="Put a stored copy of a WordPress site in a new folder beside the site (called by the workflow)"
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Failure, required, run, task, type RunOptions } from "../lib/task.ts";
import { quote, step, withHosting } from "../lib/website-hosting.ts";
import { storageSettings } from "../lib/wordpress-backup.ts";

await task(() => withHosting(async ({ name, folder, remote, copy }) => {
    const restic = (args: string[], options: RunOptions = {}) => run("restic", args, { env: storageSettings(process.env), ...options });
    const { RESTORE_DAY } = required(["RESTORE_DAY"]);
    if (RESTORE_DAY !== "latest" && !/^\d{4}-\d{2}-\d{2}$/.test(RESTORE_DAY)) throw new Failure("Write the day as 2026-12-31, or latest");
    const stored = join(folder, "copy");
    mkdirSync(stored);

    // The credentials only read, and a lock is a file to write.
    const list = JSON.parse(restic(["snapshots", "--no-lock", "--json", "--host", name], { capture: true }).output) as { id: string; time: string; tags: string[] }[];
    const of = (tag: string): string => {
        const found = list.filter((each) => each.tags.includes(tag) && (RESTORE_DAY === "latest" || each.time.startsWith(RESTORE_DAY)));
        const last = found.sort((a, b) => a.time.localeCompare(b.time)).at(-1);
        if (!last) throw new Failure(`No copy of the ${tag} for ${RESTORE_DAY}. Days with a copy: ${[...new Set(list.map((each) => each.time.slice(0, 10)))].join(", ")}`);
        return last.id;
    };

    await step("Read the copy", () => {
        restic(["restore", "--no-lock", of("database"), "--target", stored]);
        restic(["restore", "--no-lock", of("files"), "--target", join(stored, "files")]);
    });
    const beside = `restored-${name}-${RESTORE_DAY}`;
    await step("Write it on the server, outside the site", () => {
        // mkdir without -p: an earlier copy is never overwritten.
        remote(`mkdir -m 700 ${quote(beside)}`);
        copy(["--archive", "--no-owner", "--no-group", `${stored}/`, `wordpress:${beside}/`]);
        // rsync gave the folder the permissions of the one it came from.
        remote(`chmod 700 ${quote(beside)}`);
    });
    console.log(`The copy is in the home folder of the hosting: ${beside}. The site was not touched.`);
}));
