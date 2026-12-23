import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { required } from "../../lib/inputs.ts";
import { run, type RunOptions } from "../../lib/run.ts";
import { Failure, task } from "../../lib/task.ts";
import { step } from "../../lib/website-hosting.ts";
import { openStorage, readCopy } from "./wordpress-backup.ts";

// Made for a machine that is destroyed afterwards: it cleans nothing.
await task(async () => {
    const site = required(["GITHUB_REPOSITORY"]).GITHUB_REPOSITORY.split("/").at(-1) ?? "";
    const storage = openStorage(process.env);
    const copy = mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), "wordpress-copy-"));
    // The code of the site runs in there: it gets no credential of this job, and compose.yaml gives it no way out.
    const env = { COPY: copy, COPY_OWNER: `${process.getuid?.()}:${process.getgid?.()}` };
    const compose = (args: string[], options: RunOptions = {}) => run("docker", ["compose", "--file", join(import.meta.dirname, "compose.yaml"), ...args], { env, ...options });
    const inSite = (...command: string[]) => compose(["exec", "--no-TTY", "website", ...command], { capture: true }).output.trim();
    try {
        // Two files that caching plugins leave look for programs and folders that only the hosting has.
        await step("Read the latest copy", () => readCopy(storage, site, "latest", copy, ["/wp-content/object-cache.php", "/wp-content/advanced-cache.php"]));
        await step("Start the site from it, with no way out to the internet", () => void compose(["up", "--detach", "--wait", "--wait-timeout", "600"]));
        await step("Look at the site", () => {
            const pages = Number(inSite("wp", "post", "list", "--post_type=any", "--post_status=publish", "--format=count", "--skip-plugins", "--skip-themes"));
            if (!(pages > 0)) throw new Failure("The restored database has no published page");
            if (!/<\/html>/i.test(inSite("wget", "-q", "-O", "-", "http://127.0.0.1:8080/"))) throw new Failure("The restored site does not show its home page");
            console.log(`The copy works: ${pages} published pages, and the home page opens`);
        });
    } catch (error) {
        // What the programs say, for who has to look.
        compose(["logs", "--tail", "60"], { accept: [0, 1] });
        compose(["exec", "--no-TTY", "website", "wget", "-S", "-O", "/dev/null", "http://127.0.0.1:8080/"], { accept: [0, 1] });
        throw error;
    }
});
