import assert from "node:assert/strict";
import { test } from "node:test";
import { bazelProxy, bazelSettings, cacheSettings } from "./build-cache.ts";

const settings = cacheSettings({
    CLOUDFLARE_R2_ACCESS_KEY_ID: "id",
    CLOUDFLARE_R2_SECRET_ACCESS_KEY: "secret",
    CLOUDFLARE_R2_SESSION_TOKEN: "session",
    CLOUDFLARE_R2_ENDPOINT: "https://account.r2.example",
    CLOUDFLARE_R2_BUCKET: "build-cache",
    CLOUDFLARE_R2_PREFIX: "42/",
});

test("every tool stays in the space of its repository", () => {
    assert.equal(settings.SCCACHE_S3_KEY_PREFIX, "42/sccache");
    assert.equal(bazelProxy(settings, "/x").env.BAZEL_REMOTE_S3_PREFIX, "42/bazel");
});
test("the credentials stay out of the arguments, which any process can read", () => {
    const { args, env } = bazelProxy(settings, "/x");
    assert.equal(args.some((each) => ["id", "secret", "session"].includes(each)), false);
    assert.equal(env.BAZEL_REMOTE_S3_ENDPOINT, "account.r2.example");
});
test("Bazel downloads through the cache, and never resolves a version in CI", () => {
    assert.ok(bazelProxy(settings, "/x").args.includes("--experimental_remote_asset_api"));
    assert.match(bazelSettings, /^common --experimental_remote_downloader=grpc:\/\/127\.0\.0\.1:9092$/m);
    assert.match(bazelSettings, /^common --lockfile_mode=error$/m);
});
