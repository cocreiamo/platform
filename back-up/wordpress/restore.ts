import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { required } from "../../lib/inputs.ts";
import { task } from "../../lib/task.ts";
import { quote, step, withHosting } from "../../lib/website-hosting.ts";
import { openStorage, readCopy } from "./wordpress-backup.ts";

await task(() => withHosting(async ({ name, folder, remote, copy }) => {
    const { RESTORE_DAY } = required(["RESTORE_DAY"]);
    const stored = join(folder, "copy");
    mkdirSync(stored);

    await step("Read the copy", () => readCopy(openStorage(process.env), name, RESTORE_DAY, stored));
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
