import assert from "node:assert/strict";
import { test } from "node:test";
import { bazelProxy, bazelrcOf, bazelSettings, cacheSettings, configOf, environmentFile, portsOf, serviceOf } from "./build-cache.ts";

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

const connection = { owner: "cocreiamo", repository: "anima", id: 1234567, account: "account", bazelRemote: "/opt/bazel-remote" };
const key = { id: "key-id", secret: "key-secret" };

test("a computer reads the same space as CI, with the key of its person kept out of the unit", () => {
    const env = environmentFile(connection, key);
    assert.match(env, /^BAZEL_REMOTE_S3_PREFIX=1234567\/bazel$/m);
    assert.match(env, /^BAZEL_REMOTE_S3_BUCKET=build-cache$/m);
    assert.match(env, /^BAZEL_REMOTE_S3_ENDPOINT=account\.r2\.cloudflarestorage\.com$/m);
    assert.match(env, /^BAZEL_REMOTE_S3_SECRET_ACCESS_KEY=key-secret$/m);
    assert.doesNotMatch(env, /SESSION_TOKEN/);
    const unit = serviceOf(connection);
    assert.doesNotMatch(unit, /key-id|key-secret/);
    assert.match(unit, /^EnvironmentFile=%h\/\.config\/cocreiamo\/build-cache\/1234567\.env$/m);
    assert.match(unit, /^ExecStart=\/opt\/bazel-remote --dir %h\/\.cache\/bazel-remote\/1234567 .*--grpc_address 127\.0\.0\.1:\d+ /m);
    assert.throws(() => environmentFile(connection, { id: "a\nINJECTED=1", secret: "s" }));
});
test("each project has ports of its own", () => {
    const seen = new Map<number, number>();
    for (let id = 1; id < 20000; id += 7) {
        const { grpc, http } = portsOf(id);
        assert.ok(grpc >= 20000 && http < 65536 && http === grpc + 1);
        assert.equal(seen.get(grpc), undefined);
        seen.set(grpc, id);
    }
});
test("connecting again replaces the settings of that project, and keeps the rest of ~/.bazelrc", () => {
    const first = bazelrcOf("startup --max_idle_secs=5\n", connection);
    assert.match(first, /^startup --max_idle_secs=5$/m);
    assert.match(first, new RegExp(`^common:${configOf("anima")} --remote_cache=grpc://127\\.0\\.0\\.1:${portsOf(connection.id).grpc}$`, "m"));
    assert.match(first, /^common:build-cache-anima --noremote_upload_local_results$/m);
    const again = bazelrcOf(first, { ...connection, id: 7 });
    assert.equal(again.split("# build-cache:connect cocreiamo/anima").length, 2);
    assert.match(again, new RegExp(`:${portsOf(7).grpc}$`, "m"));
    const other = bazelrcOf(again, { ...connection, repository: "rogita", id: 9 });
    assert.match(other, /^common:build-cache-anima /m);
    assert.match(other, /^common:build-cache-rogita /m);
    assert.equal(bazelrcOf("", connection).startsWith("# build-cache:connect"), true);
});
