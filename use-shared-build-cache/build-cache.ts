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
export function bazelProxy(settings: ReturnType<typeof cacheSettings>, folder: string) {
    return {
        args: ["--dir", folder, "--max_size", "5", "--grpc_address", BAZEL_ADDRESS, "--http_address", "127.0.0.1:9090", "--experimental_remote_asset_api"],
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
