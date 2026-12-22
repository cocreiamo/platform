#!/usr/bin/env node
//MISE description="Once per person and project: Bazel on this computer reads the project's space of the shared build cache, as CI does, signed in with Cloudflare Access"
//MISE tools={"aqua:cloudflare/cloudflared"="2026.12.2"}
// Run it again when the session of Access has ended (24 hours): it signs in again in the browser.
// The cache is served by serve-build-cache/ of the platform, read only, behind Cloudflare Access: no key is kept on this
// computer. `cloudflared access login` keeps the token of the session in ~/.cloudflared; the credential helper written
// here hands it to Bazel (https://github.com/EngFlow/credential-helper-spec). The project's .bazelrc names its settings
// with `common --config=build-cache-<repository>`.
// A computer connected before this version ran bazel-remote as a service of the user: it is stopped and removed.
import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { bazelrcOf, CACHE_URL, cacheUrlOf, configOf, helperOf } from "../../../use-shared-build-cache/build-cache.ts";
import { run } from "../../../lib/run.ts";
import { Failure, task } from "../../../lib/task.ts";

/** The program on PATH, by its full path: Bazel starts the helper without mise. */
function located(program: string): string {
    for (const folder of (process.env.PATH ?? "").split(delimiter)) {
        try {
            accessSync(join(folder, program), constants.X_OK);
            return join(folder, program);
        } catch { /* the next folder */ }
    }
    throw new Failure(`${program} is not installed`);
}

/** The bazel-remote of the previous version, a systemd service of the user with a key of R2 beside it. */
function removeOldService(id: number, config: string): void {
    const unit = join(homedir(), ".config", "systemd", "user", `build-cache-${id}.service`);
    if (existsSync(unit)) {
        run("systemctl", ["--user", "disable", "--now", `build-cache-${id}.service`]);
        rmSync(unit);
        run("systemctl", ["--user", "daemon-reload"]);
    }
    rmSync(join(config, `${id}.env`), { force: true });
    rmSync(join(homedir(), ".cache", "bazel-remote", String(id)), { recursive: true, force: true });
}

await task(() => {
    const repository = JSON.parse(run("gh", ["api", "repos/{owner}/{repo}", "--jq", "{owner: .owner.login, repository: .name, id: .id}"], { capture: true }).output) as { owner: string; repository: string; id: number };
    const config = join(homedir(), ".config", "cocreiamo", "build-cache");
    mkdirSync(config, { recursive: true, mode: 0o700 });
    removeOldService(repository.id, config);

    // The browser opens on the sign-in of Access; the token stays in ~/.cloudflared until the session ends.
    const cloudflared = located("cloudflared");
    run("cloudflared", ["access", "login", CACHE_URL]);

    const helper = join(config, "credential-helper");
    writeFileSync(helper, helperOf(cloudflared));
    chmodSync(helper, 0o755);
    const bazelrc = join(homedir(), ".bazelrc");
    writeFileSync(bazelrc, bazelrcOf(existsSync(bazelrc) ? readFileSync(bazelrc, "utf8") : "", { ...repository, helper }));
    console.log(`~/.bazelrc holds the config ${configOf(repository.repository)}, which the project's .bazelrc names:`
        + ` Bazel reads ${cacheUrlOf(repository.id)} with the session of Access, and builds by itself when it has ended.`);
});
