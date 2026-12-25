// Builds the status page and its checker from the copy of UptimeFlare in upstream/, with our uptime.config.ts in the
// place of theirs and the sites that the file SITES lists. Their code is never changed: the build works on a copy,
// outside this repository, so that their tools see a project of its own.
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { required } from "../../lib/inputs.ts";
import { run } from "../../lib/run.ts";
import { Failure, task } from "../../lib/task.ts";
import { BUILT, ENTRY, INSTALLED, UPSTREAM } from "./built.ts";
import { sitesOf } from "./sites.ts";

/** Fails when a step left no file, or an empty one, where the Worker starts from: the failure names the step. */
function written(folder: string, file: string, step: string): void {
    if (!statSync(join(folder, file), { throwIfNoEntry: false })?.size) throw new Failure(`The build wrote no ${file}: \`${step}\` ended well and left none`);
}

await task(() => {
    const { SITES } = required(["SITES"]);
    if (!existsSync(SITES)) throw new Failure("There is no status.yaml: the repository that publishes the page lists in it the sites to watch");
    const sites = sitesOf(readFileSync(SITES, "utf8"));
    const copy = mkdtempSync(join(tmpdir(), "status-"));
    cpSync(UPSTREAM, copy, { recursive: true });
    cpSync("services/status/uptime.config.ts", join(copy, "uptime.config.ts"));
    writeFileSync(join(copy, "sites.json"), JSON.stringify(sites));
    // Their tools report how they are used to their makers unless told not to.
    // Before its banner, wrangler asks the npm registry for its newest version, once an hour for the whole machine
    // (update-check 1.5.4, read in wrangler 4.54.0). When that answer breaks off half way, wrangler ends with 0,
    // says nothing and builds nothing. Without the banner it does not ask: this build needs no network after `npm ci`.
    const env = { NEXT_TELEMETRY_DISABLED: "1", VERCEL_TELEMETRY_DISABLED: "1", WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" };
    const worker = join(copy, "worker");
    // What their lock files name, and nothing newer. No package runs a program of its own while it is installed.
    for (const folder of INSTALLED) run("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: join(copy, folder), env });
    run("npx", ["--no-install", "next-on-pages"], { cwd: copy, env });
    // Written in a folder of this run alone, beside BUILT and so on the same disk, and given its name only when it is
    // whole: a second run in the same clone cannot remove what this one is writing, and nobody reads a half of it.
    const fresh = mkdtempSync(`${BUILT}-`);
    try {
        run("npx", ["--no-install", "wrangler", "deploy", "--dry-run", "--outdir", resolve(fresh, "checker")], { cwd: worker, env });
        written(fresh, ENTRY.checker, "wrangler deploy --dry-run");
        cpSync(join(copy, ".vercel/output/static"), join(fresh, "page"), { recursive: true });
        written(fresh, ENTRY.page, "next-on-pages");
        // A folder of mkdtemp is for its owner alone: this one is read as any built folder is.
        chmodSync(fresh, 0o755);
        rmSync(BUILT, { recursive: true, force: true });
        renameSync(fresh, BUILT);
    } finally {
        rmSync(fresh, { recursive: true, force: true });
        rmSync(copy, { recursive: true, force: true });
    }
    // A number only: which sites they are does not belong in a log.
    console.log(`The page and its checker are in ${BUILT}, for ${sites.length} ${sites.length === 1 ? "site" : "sites"}`);
});
