// Builds the status page and its checker from the copy of UptimeFlare in upstream/, with our uptime.config.ts in the
// place of theirs and the sites that the file SITES lists. Their code is never changed: the build works on a copy,
// outside this repository, so that their tools see a project of its own.
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { required } from "../../lib/inputs.ts";
import { run } from "../../lib/run.ts";
import { Failure, task } from "../../lib/task.ts";
import { BUILT, ENTRY, INSTALLED, UPSTREAM } from "./built.ts";
import { sitesOf } from "./sites.ts";

await task(() => {
    const { SITES } = required(["SITES"]);
    if (!existsSync(SITES)) throw new Failure("There is no status.yaml: the repository that publishes the page lists in it the sites to watch");
    const sites = sitesOf(readFileSync(SITES, "utf8"));
    const copy = mkdtempSync(join(tmpdir(), "status-"));
    cpSync(UPSTREAM, copy, { recursive: true });
    cpSync("services/status/uptime.config.ts", join(copy, "uptime.config.ts"));
    writeFileSync(join(copy, "sites.json"), JSON.stringify(sites));
    // Their tools report how they are used to their makers unless told not to.
    const env = { NEXT_TELEMETRY_DISABLED: "1", VERCEL_TELEMETRY_DISABLED: "1", WRANGLER_SEND_METRICS: "false" };
    const worker = join(copy, "worker");
    // What their lock files name, and nothing newer. No package runs a program of its own while it is installed.
    for (const folder of INSTALLED) run("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: join(copy, folder), env });
    run("npx", ["--no-install", "next-on-pages"], { cwd: copy, env });
    rmSync(BUILT, { recursive: true, force: true });
    run("npx", ["--no-install", "wrangler", "deploy", "--dry-run", "--outdir", resolve(BUILT, "checker")], { cwd: worker, env });
    cpSync(join(copy, ".vercel/output/static"), join(BUILT, "page"), { recursive: true });
    rmSync(copy, { recursive: true });
    for (const file of Object.values(ENTRY)) if (!statSync(join(BUILT, file), { throwIfNoEntry: false })?.size) throw new Failure(`The build wrote no ${file}`);
    // A number only: which sites they are does not belong in a log.
    console.log(`The page and its checker are in ${BUILT}, for ${sites.length} ${sites.length === 1 ? "site" : "sites"}`);
});
