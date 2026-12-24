import { closeSync, mkdirSync, openSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { hand } from "../../lib/inputs.ts";
import { type RunOptions } from "../../lib/run.ts";
import { Failure, task } from "../../lib/task.ts";
import { step, withHosting } from "../../lib/website-hosting.ts";
import { exportDatabase, isWhole, openStorage } from "./wordpress-backup.ts";

/** The last characters of a file, however large it is. */
function endOf(path: string): string {
    const end = Buffer.alloc(4096);
    const file = openSync(path, "r");
    try {
        return end.toString("utf8", 0, readSync(file, end, 0, end.length, Math.max(0, statSync(path).size - end.length)));
    } finally {
        closeSync(file);
    }
}

await task(() => withHosting(async ({ name, server, folder, sshSettings, ssh, copy }) => {
    const storage = openStorage(process.env);
    const [files, archive, readBack] = [join(folder, "files"), join(folder, "archive"), join(folder, "read-back")];
    mkdirSync(files);
    const restic = (args: string[], options: RunOptions = {}) => storage.restic({ folder: archive }, args, options);
    const now = new Date().toISOString();
    const ofThisMonth = storage.archives().filter((each) => each.startsWith(now.slice(0, 7))).at(-1);
    const stored = ofThisMonth ?? now.slice(0, 16).replace(":", "");

    await step(ofThisMonth ? "Bring the archive of this month here" : "Begin the archive of this month", () => {
        if (ofThisMonth) storage.fetch(ofThisMonth, archive);
        else restic(["init"]);
    });
    // The host of a copy is the name of the repository today, for a person who lists the copies. Nothing looks for a
    // copy by it: see `Storage`. restic would write the name of the runner there, another one every night; and it
    // reads only what changed since the last copy of the same host, so the first night after a rename it reads all,
    // as on the first night of a month. Nothing here deletes copies. Whoever adds `restic forget` must know that it
    // keeps by host unless told otherwise (`--group-by`), and a renamed repository has two.
    await step("Copy the database", () => {
        // restic stores nothing when the export fails.
        restic(["backup", "--host", name, "--tag", "database", "--stdin-filename", "wordpress-database.sql",
            "--stdin-from-command", "--", ssh, "-F", sshSettings, "wordpress", exportDatabase(server.path)]);
        restic(["restore", "latest", "--tag", "database", "--target", readBack]);
        if (!isWhole(endOf(join(readBack, "wordpress-database.sql")))) throw new Failure("The stored database is not complete");
    });
    await step("Copy the files", () => {
        // 24: a file was deleted while it was read, which a live site does.
        copy(["--archive", "--no-owner", "--no-group",
            "--exclude=/wp-content/cache/", "--exclude=/wp-content/litespeed/", "--exclude=/wp-content/upgrade/",
            `wordpress:${server.path}/`, `${files}/`], { accept: [0, 24] });
        if (!statSync(join(files, "wp-config.php"), { throwIfNoEntry: false })) throw new Failure("The folder of the address holds no wp-config.php");
        restic(["backup", "--host", name, "--tag", "files", "--ignore-inode", "--ignore-ctime", "."], { cwd: files });
    });
    await step("Store what is new, and read it back", () => {
        storage.send(archive, stored);
        storage.restic(stored, ["check", "--read-data-subset=5%"]);
    });
    if (process.env.GITHUB_OUTPUT) hand("GITHUB_OUTPUT", { "new-archive": String(!ofThisMonth) });
}));
