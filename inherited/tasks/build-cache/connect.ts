#!/usr/bin/env node
//MISE description="Once per person and project: Bazel on this computer reads the project's space of the shared build cache, as CI does, signed in with Cloudflare Access"
// Run it again when the session of Access has ended (24 hours): it signs in again in the browser.
// The cache is served by services/build-cache/ of the platform, read only, behind Cloudflare Access: no key is kept on this
// computer. `cloudflared access login` keeps the token of the session in ~/.cloudflared; the credential helper written
// here hands it to Bazel (https://github.com/EngFlow/credential-helper-spec). The project's .bazelrc names its settings
// with `common --config=build-cache-<repository>`.
// A computer connected before this version ran bazel-remote as a service of the user: it is stopped and removed.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { bazelrcOf, CACHE_URL, cacheUrlOf, configOf, helperOf } from "../../../cache/build-cache.ts";
import { run } from "../../../lib/run.ts";
import { task } from "../../../lib/task.ts";
import { tool } from "../../../lib/tool.ts";

/** The bazel-remote of the previous version, a systemd service of the user with a key of R2 beside it. */
function removeOldService(id: number, config: string): void {
    const unit = join(homedir(), ".config", "systemd", "user", `build-cache-${id}.service`);
    if (existsSync(unit)) {
        // The service manager of the computer of a person: no job runs this command, and no lock can name it.
        run("systemctl", ["--user", "disable", "--now", `build-cache-${id}.service`], { ofTheComputer: true });
        rmSync(unit);
        run("systemctl", ["--user", "daemon-reload"], { ofTheComputer: true });
    }
    rmSync(join(config, `${id}.env`), { force: true });
    rmSync(join(homedir(), ".cache", "bazel-remote", String(id)), { recursive: true, force: true });
}

await task(() => {
    const repository = JSON.parse(run(tool("gh"), ["api", "repos/{owner}/{repo}", "--jq", "{owner: .owner.login, repository: .name, id: .id}"], { capture: true }).output) as { owner: string; repository: string; id: number };
    const config = join(homedir(), ".config", "cocreiamo", "build-cache");
    mkdirSync(config, { recursive: true, mode: 0o700 });
    removeOldService(repository.id, config);

    // The browser opens on the sign-in of Access; the token stays in ~/.cloudflared until the session ends.
    // cloudflared is a tool of the platform. The helper keeps its full path: Bazel starts it without mise.
    const cloudflared = tool("cloudflared", "aqua:cloudflare/cloudflared");
    run(cloudflared, ["access", "login", CACHE_URL]);

    const helper = join(config, "credential-helper");
    writeFileSync(helper, helperOf(cloudflared));
    chmodSync(helper, 0o755);
    const bazelrc = join(homedir(), ".bazelrc");
    writeFileSync(bazelrc, bazelrcOf(existsSync(bazelrc) ? readFileSync(bazelrc, "utf8") : "", { ...repository, helper }));
    console.log(`~/.bazelrc holds the config ${configOf(repository.repository)}, which the project's .bazelrc names:`
        + ` Bazel reads ${cacheUrlOf(repository.id)} with the session of Access, and builds by itself when it has ended.`);
});
