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

/**
 * Bazel cannot speak S3: bazel-remote, in the same job, stands between the two. The credentials stay out of the arguments.
 * Its blobs are kept as they are (--storage_mode uncompressed), so that services/build-cache/ hands them to a person's Bazel
 * unchanged: in its default mode, zstd, a blob of the CAS is a file of its own format under cas.v2/
 * (cache/s3proxy/s3proxy.go of bazel-remote 2.6.4, objectKeyV1 and objectKeyV2).
 */
export function bazelProxy(settings: ReturnType<typeof cacheSettings>, folder: string, grpc = BAZEL_ADDRESS, http = "127.0.0.1:9090") {
    return {
        args: ["--dir", folder, "--max_size", "5", "--grpc_address", grpc, "--http_address", http, "--experimental_remote_asset_api", "--storage_mode", "uncompressed"],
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
 * A person's computer reads the same space as CI, never writes it, through services/build-cache/: a Worker in front of the
 * bucket that speaks Bazel's HTTP cache protocol (https://bazel.build/remote/caching#http-caching), behind Cloudflare
 * Access. No key is kept: Bazel asks a credential helper (https://github.com/EngFlow/credential-helper-spec) for the
 * token of Access of the person, which `cloudflared access login` made and which lasts the session of Access.
 * The host carries the caches for people, one namespace each by path: Bazel's is /bazel/.
 */
export const CACHE_HOST = "cache.cocreiamo.com";
export const CACHE_URL = `https://${CACHE_HOST}`;

export interface Connection { owner: string; repository: string; id: number; helper: string }

/** The name a project's .bazelrc gives the settings of its cache: its .bazelrc writes `common --config=<name>`. */
export const configOf = (repository: string) => `build-cache-${repository}`;

/** Where a repository's space is: /bazel/<id> of the host, which the Worker reads at <id>/bazel/ of the bucket, as bazel-remote writes it in CI. */
export const cacheUrlOf = (id: number) => `${CACHE_URL}/bazel/${id}`;

/**
 * The credential helper, a program of the spec's protocol: whatever it is asked, it answers with the header that Access
 * reads from a program (cf-access-token: https://developers.cloudflare.com/cloudflare-one/tutorials/cli/).
 * Without a session it answers no header and says why: Bazel then misses the cache and builds by itself.
 */
export function helperOf(cloudflared: string): string {
    if (!/^\/[A-Za-z0-9._\/+-]+$/.test(cloudflared)) throw new Error(`${cloudflared}: not a plain absolute path`);
    return [
        "#!/bin/sh",
        "# The token of Cloudflare Access for the build cache, as Bazel's credential helper (written by build-cache:connect).",
        "cat >/dev/null",
        `if token=$(${cloudflared} access token -app=${CACHE_URL} 2>/dev/null) && [ -n "$token" ]; then`,
        `  printf '{"headers":{"cf-access-token":["%s"]}}\\n' "$token"`,
        "else",
        "  echo 'build cache: no session of Cloudflare Access; mise run build-cache:connect signs in again' >&2",
        "  printf '{}\\n'",
        "fi",
        "",
    ].join("\n");
}

/**
 * The settings of ~/.bazelrc for one project, between two marks so that connecting again replaces them. They live under
 * the project's config, which only its .bazelrc names: another project, and CI, never read them. Results come from the
 * cache and nothing is sent to it (https://bazel.build/reference/command-line-reference#flag--remote_upload_local_results);
 * when the cache does not answer, Bazel builds by itself.
 */
export function bazelrcOf(current: string, connection: Connection): string {
    const config = configOf(connection.repository);
    const begin = `# build-cache:connect ${connection.owner}/${connection.repository}`;
    const end = `# end of ${begin.slice(2)}`;
    const block = [
        begin,
        `common:${config} --remote_cache=${cacheUrlOf(connection.id)}`,
        `common:${config} --credential_helper=${CACHE_HOST}=${connection.helper}`,
        `common:${config} --noremote_upload_local_results`,
        `common:${config} --remote_local_fallback`,
        end,
    ].join("\n");
    const lines = current.split("\n");
    const from = lines.indexOf(begin);
    const to = lines.indexOf(end);
    const kept = from >= 0 && to > from ? [...lines.slice(0, from), ...lines.slice(to + 1)].join("\n") : current;
    return `${kept.replace(/\n*$/, "")}${kept.trim() ? "\n" : ""}${block}\n`;
}
