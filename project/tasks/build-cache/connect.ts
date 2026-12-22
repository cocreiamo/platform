#!/usr/bin/env node
//MISE description="Once per person and project: Bazel on this computer reads the project's space of the shared build cache, as CI does"
//MISE tools={"github:buchgr/bazel-remote"="2.6.4"}
//USAGE flag "--account <id>" help="The Cloudflare account of the bucket build-cache: its R2 endpoint is https://<id>.r2.cloudflarestorage.com"
// The key is a token of R2 issued to the person, Object Read only on the bucket build-cache
// (https://developers.cloudflare.com/r2/api/tokens/). It is read from stdin, two lines: its Access Key ID, then its
// Secret Access Key, as `pass show r2/build-cache | mise run build-cache:connect --account <id>`. It is kept in
// ~/.config/cocreiamo/build-cache/<repository id>.env, readable by the person alone, and never shown.
// bazel-remote runs as a service of the user (systemd); the project's .bazelrc names its settings with
// `common --config=build-cache-<repository>`. To undo it: systemctl --user disable --now build-cache-<repository id>.
import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { bazelrcOf, configOf, environmentFile, portsOf, serviceOf } from "../../../use-shared-build-cache/build-cache.ts";
import { required } from "../../../lib/inputs.ts";
import { run } from "../../../lib/run.ts";
import { Failure, task } from "../../../lib/task.ts";

/** The program on PATH, by its full path: systemd starts it without mise. */
function located(program: string): string {
    for (const folder of (process.env.PATH ?? "").split(delimiter)) {
        try {
            accessSync(join(folder, program), constants.X_OK);
            return join(folder, program);
        } catch { /* the next folder */ }
    }
    throw new Failure(`${program} is not installed`);
}

await task(() => {
    const { usage_account: account } = required(["usage_account"], process.env, "Give --account");
    if (!/^[a-f0-9]{32}$/.test(account)) throw new Failure("--account: the 32 hexadecimal characters of a Cloudflare account id");
    const [id, secret] = readFileSync(0, "utf8").split("\n").map((line) => line.trim());
    if (!id || !secret) throw new Failure("stdin: the Access Key ID, then the Secret Access Key, one per line");
    const repository = JSON.parse(run("gh", ["api", "repos/{owner}/{repo}", "--jq", "{owner: .owner.login, repository: .name, id: .id}"], { capture: true }).output) as { owner: string; repository: string; id: number };
    const connection = { ...repository, account, bazelRemote: located("bazel-remote") };

    const config = join(homedir(), ".config", "cocreiamo", "build-cache");
    mkdirSync(config, { recursive: true, mode: 0o700 });
    const env = join(config, `${repository.id}.env`);
    writeFileSync(env, environmentFile(connection, { id, secret }), { mode: 0o600 });
    chmodSync(env, 0o600);
    mkdirSync(join(homedir(), ".cache", "bazel-remote", String(repository.id)), { recursive: true });
    const units = join(homedir(), ".config", "systemd", "user");
    mkdirSync(units, { recursive: true });
    const service = `build-cache-${repository.id}`;
    writeFileSync(join(units, `${service}.service`), serviceOf(connection));
    run("systemctl", ["--user", "daemon-reload"]);
    run("systemctl", ["--user", "enable", "--now", `${service}.service`]);
    run("systemctl", ["--user", "restart", `${service}.service`]);

    const bazelrc = join(homedir(), ".bazelrc");
    writeFileSync(bazelrc, bazelrcOf(existsSync(bazelrc) ? readFileSync(bazelrc, "utf8") : "", connection));
    console.log(`bazel-remote listens on 127.0.0.1:${portsOf(repository.id).grpc} (systemctl --user status ${service});`
        + ` ~/.bazelrc holds the config ${configOf(repository.repository)}, which the project's .bazelrc names.`);
});
