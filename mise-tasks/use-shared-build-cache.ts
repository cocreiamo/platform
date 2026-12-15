#!/usr/bin/env node
//MISE description="Point the build tools of the job at the shared cache (called by the action)"
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, openSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { bazelProxy, bazelSettings, cacheSettings } from "../lib/build-cache.ts";
import { Failure, hand, required, task } from "../lib/task.ts";

await task(async () => {
    const settings = cacheSettings(required([
        "CLOUDFLARE_R2_ACCESS_KEY_ID", "CLOUDFLARE_R2_SECRET_ACCESS_KEY", "CLOUDFLARE_R2_SESSION_TOKEN",
        "CLOUDFLARE_R2_ENDPOINT", "CLOUDFLARE_R2_BUCKET", "CLOUDFLARE_R2_PREFIX",
    ]));
    hand("GITHUB_ENV", settings);

    const { PROJECT } = required(["PROJECT"]);
    if (!existsSync(join(PROJECT, "MODULE.bazel"))) return;
    const folder = mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), "bazel-remote-"));
    const proxy = bazelProxy(settings, join(folder, "cache"));
    const log = openSync(join(folder, "log"), "a");
    // It outlives this step, and ends with the machine.
    const child = spawn("bazel-remote", proxy.args, { env: { PATH: process.env.PATH, ...proxy.env }, detached: true, stdio: ["ignore", log, log] });
    child.on("error", () => {});
    child.unref();
    for (let attempt = 0; attempt < 50; attempt++) {
        const ready = await fetch("http://127.0.0.1:9090/status", { signal: AbortSignal.timeout(1000) }).then((answer) => answer.ok, () => false);
        if (ready) {
            appendFileSync(join(homedir(), ".bazelrc"), bazelSettings);
            return console.log("Bazel uses the shared build cache");
        }
        await wait(200);
    }
    throw new Failure("bazel-remote did not start");
});
