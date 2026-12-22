/** What the broker hands to the job, under the names that S3 tools and sccache read by themselves. */
export function cacheSettings(env: Record<"CLOUDFLARE_R2_ACCESS_KEY_ID" | "CLOUDFLARE_R2_SECRET_ACCESS_KEY" | "CLOUDFLARE_R2_SESSION_TOKEN" | "CLOUDFLARE_R2_ENDPOINT" | "CLOUDFLARE_R2_BUCKET" | "CLOUDFLARE_R2_PREFIX", string>) {
    return {
        AWS_ACCESS_KEY_ID: env.CLOUDFLARE_R2_ACCESS_KEY_ID,
        AWS_SECRET_ACCESS_KEY: env.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
        AWS_SESSION_TOKEN: env.CLOUDFLARE_R2_SESSION_TOKEN,
        AWS_ENDPOINT_URL_S3: env.CLOUDFLARE_R2_ENDPOINT,
        AWS_REGION: "auto",
        BUILD_CACHE_BUCKET: env.CLOUDFLARE_R2_BUCKET,
        BUILD_CACHE_PREFIX: env.CLOUDFLARE_R2_PREFIX,
        SCCACHE_BUCKET: env.CLOUDFLARE_R2_BUCKET,
        SCCACHE_S3_KEY_PREFIX: `${env.CLOUDFLARE_R2_PREFIX}sccache`,
        SCCACHE_ENDPOINT: env.CLOUDFLARE_R2_ENDPOINT,
        SCCACHE_REGION: "auto",
    };
}

export const BAZEL_ADDRESS = "127.0.0.1:9092";

/** Bazel cannot speak S3: bazel-remote, in the same job, stands between the two. The credentials stay out of the arguments. */
export function bazelProxy(settings: ReturnType<typeof cacheSettings>, folder: string, grpc = BAZEL_ADDRESS, http = "127.0.0.1:9090") {
    return {
        args: ["--dir", folder, "--max_size", "5", "--grpc_address", grpc, "--http_address", http, "--experimental_remote_asset_api"],
        env: {
            BAZEL_REMOTE_S3_AUTH_METHOD: "access_key",
            BAZEL_REMOTE_S3_ENDPOINT: new URL(settings.AWS_ENDPOINT_URL_S3).host,
            BAZEL_REMOTE_S3_BUCKET: settings.BUILD_CACHE_BUCKET,
            BAZEL_REMOTE_S3_PREFIX: `${settings.BUILD_CACHE_PREFIX}bazel`,
            BAZEL_REMOTE_S3_REGION: settings.AWS_REGION,
            BAZEL_REMOTE_S3_ACCESS_KEY_ID: settings.AWS_ACCESS_KEY_ID,
            BAZEL_REMOTE_S3_SECRET_ACCESS_KEY: settings.AWS_SECRET_ACCESS_KEY,
            BAZEL_REMOTE_S3_SESSION_TOKEN: settings.AWS_SESSION_TOKEN,
        },
    };
}

/**
 * What every Bazel project runs with in CI, appended to ~/.bazelrc (https://bazel.build/run/bazelrc):
 * - results come from the shared cache, and Bazel builds by itself when it does not answer
 *   (https://bazel.build/remote/caching);
 * - every download (http_archive, http_file, a toolchain) is asked of bazel-remote first, by its checksum, through the
 *   Remote Asset API (https://github.com/buchgr/bazel-remote#experimental-remote-asset-api-support), so a pinned
 *   download comes from the cache once anyone has fetched it; without the cache, from the internet;
 * - MODULE.bazel.lock must already say everything: CI never resolves a version by itself
 *   (https://bazel.build/external/lockfile).
 */
export const bazelSettings = [
    `common --remote_cache=grpc://${BAZEL_ADDRESS}`,
    "common --remote_local_fallback",
    `common --experimental_remote_downloader=grpc://${BAZEL_ADDRESS}`,
    "common --experimental_remote_downloader_local_fallback",
    "common --lockfile_mode=error",
].join("\n") + "\n";

/**
 * A person's computer reaches the same space as CI, read only, with a key of R2 issued to that person (an API token of
 * Object Read on the bucket: https://developers.cloudflare.com/r2/api/tokens/). build-cache:connect runs bazel-remote
 * as a service of the user (systemd), one for each project, on a port of its own, and gives Bazel the settings below.
 */
export interface Connection { owner: string; repository: string; id: number; account: string; bazelRemote: string }

/** The ports of a project on this computer: from its id, so that two projects never share one and nothing is kept. */
export function portsOf(id: number): { grpc: number; http: number } {
    const grpc = 20000 + (id % 20000) * 2;
    return { grpc, http: grpc + 1 };
}

/** The name a project's .bazelrc gives the settings of its cache: its .bazelrc writes `common --config=<name>`. */
export const configOf = (repository: string) => `build-cache-${repository}`;

/** The file of systemd.exec(5) that gives bazel-remote the key; written with mode 0600, never shown. */
export function environmentFile(connection: Connection, key: { id: string; secret: string }): string {
    const settings = cacheSettings({
        CLOUDFLARE_R2_ACCESS_KEY_ID: key.id, CLOUDFLARE_R2_SECRET_ACCESS_KEY: key.secret, CLOUDFLARE_R2_SESSION_TOKEN: "",
        CLOUDFLARE_R2_ENDPOINT: `https://${connection.account}.r2.cloudflarestorage.com`, CLOUDFLARE_R2_BUCKET: "build-cache",
        CLOUDFLARE_R2_PREFIX: `${connection.id}/`,
    });
    const { env } = bazelProxy(settings, "");
    for (const [name, value] of Object.entries(env)) {
        if (!/^[A-Za-z0-9._\/+=:-]*$/.test(value)) throw new Error(`${name}: a character systemd would read otherwise`);
    }
    return Object.entries(env).filter(([, value]) => value !== "").map(([name, value]) => `${name}=${value}\n`).join("");
}

/** The unit of systemd.service(5) that runs bazel-remote for one project; %h is the home folder. */
export function serviceOf(connection: Connection): string {
    const { grpc, http } = portsOf(connection.id);
    const { args } = bazelProxy(cacheSettings({
        CLOUDFLARE_R2_ACCESS_KEY_ID: "", CLOUDFLARE_R2_SECRET_ACCESS_KEY: "", CLOUDFLARE_R2_SESSION_TOKEN: "",
        CLOUDFLARE_R2_ENDPOINT: "https://unused", CLOUDFLARE_R2_BUCKET: "", CLOUDFLARE_R2_PREFIX: "",
    }), `%h/.cache/bazel-remote/${connection.id}`, `127.0.0.1:${grpc}`, `127.0.0.1:${http}`);
    return [
        "[Unit]",
        `Description=bazel-remote in front of the space of ${connection.owner}/${connection.repository} in the shared build cache, read only`,
        "",
        "[Service]",
        `EnvironmentFile=%h/.config/cocreiamo/build-cache/${connection.id}.env`,
        `ExecStart=${[connection.bazelRemote, ...args].join(" ")}`,
        "Restart=on-failure",
        "",
        "[Install]",
        "WantedBy=default.target",
        "",
    ].join("\n");
}

/**
 * The settings of ~/.bazelrc for one project, between two marks so that connecting again replaces them. They live under
 * the project's config, which only its .bazelrc names: another project, and CI, never read them. Results come from the
 * cache and nothing is sent to it: only main writes (https://bazel.build/reference/command-line-reference#flag--remote_upload_local_results).
 */
export function bazelrcOf(current: string, connection: Connection): string {
    const config = configOf(connection.repository);
    const begin = `# build-cache:connect ${connection.owner}/${connection.repository}`;
    const end = `# end of ${begin.slice(2)}`;
    const { grpc } = portsOf(connection.id);
    const block = [
        begin,
        `common:${config} --remote_cache=grpc://127.0.0.1:${grpc}`,
        `common:${config} --noremote_upload_local_results`,
        `common:${config} --experimental_remote_downloader=grpc://127.0.0.1:${grpc}`,
        `common:${config} --experimental_remote_downloader_local_fallback`,
        end,
    ].join("\n");
    const lines = current.split("\n");
    const from = lines.indexOf(begin);
    const to = lines.indexOf(end);
    const kept = from >= 0 && to > from ? [...lines.slice(0, from), ...lines.slice(to + 1)].join("\n") : current;
    return `${kept.replace(/\n*$/, "")}${kept.trim() ? "\n" : ""}${block}\n`;
}
