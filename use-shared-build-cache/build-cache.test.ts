import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { bazelProxy, bazelrcOf, bazelSettings, CACHE_HOST, CACHE_URL, cacheSettings, cacheUrlOf, configOf, helperOf } from "./build-cache.ts";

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

test("CI keeps the blobs as they are, so that the Worker serves a person the same bytes", () => {
    const { args } = bazelProxy(settings, "/x");
    assert.equal(args[args.indexOf("--storage_mode") + 1], "uncompressed");
});

const connection = { owner: "cocreiamo", repository: "anima", id: 1234567, helper: "/home/a/.config/cocreiamo/build-cache/credential-helper" };

test("the cache of people is one host, and Bazel's space is under /bazel/", () => {
    assert.equal(CACHE_HOST, "cache.cocreiamo.com");
    assert.equal(CACHE_URL, "https://cache.cocreiamo.com");
    assert.equal(cacheUrlOf(1234567), "https://cache.cocreiamo.com/bazel/1234567");
});
test("a computer reads the space of the project through the Worker, with the token of Access and no key", () => {
    const rc = bazelrcOf("", connection);
    assert.match(rc, /^common:build-cache-anima --remote_cache=https:\/\/cache\.cocreiamo\.com\/bazel\/1234567$/m);
    assert.ok(rc.split("\n").includes(`common:build-cache-anima --credential_helper=${CACHE_HOST}=/home/a/.config/cocreiamo/build-cache/credential-helper`));
    assert.match(rc, /^common:build-cache-anima --noremote_upload_local_results$/m);
    assert.match(rc, /^common:build-cache-anima --remote_local_fallback$/m);
    assert.doesNotMatch(rc, /grpc|127\.0\.0\.1/);
});
test("the helper answers the header of Access, or none, and runs only the cloudflared it was given", () => {
    const helper = helperOf("/opt/cloudflared");
    assert.match(helper, /^#!\/bin\/sh\n/);
    assert.match(helper, /\/opt\/cloudflared access token -app=https:\/\/cache\.cocreiamo\.com /);
    assert.match(helper, /"cf-access-token"/);
    assert.match(helper, /printf '\{\}\\n'/);
    for (const wrong of ["cloudflared", "/opt/x; rm -rf ~", "/opt/$(id)", "/opt/a b"]) assert.throws(() => helperOf(wrong), wrong);
});
test("connecting again replaces the settings of that project, and keeps the rest of ~/.bazelrc", () => {
    const first = bazelrcOf("startup --max_idle_secs=5\n", connection);
    assert.match(first, /^startup --max_idle_secs=5$/m);
    assert.match(first, new RegExp(`^common:${configOf("anima")} --remote_cache=`, "m"));
    const again = bazelrcOf(first, { ...connection, id: 7 });
    assert.equal(again.split("# build-cache:connect cocreiamo/anima").length, 2);
    assert.match(again, /\/7$/m);
    const other = bazelrcOf(again, { ...connection, repository: "rogita", id: 9 });
    assert.match(other, /^common:build-cache-anima /m);
    assert.match(other, /^common:build-cache-rogita /m);
    assert.equal(bazelrcOf("", connection).startsWith("# build-cache:connect"), true);
});
test("Bazel gets the token as a header when there is a session, and an empty answer otherwise", () => {
    const folder = mkdtempSync(join(tmpdir(), "helper-"));
    const ask = (cloudflared: string) => {
        const fake = join(folder, "cloudflared");
        writeFileSync(fake, cloudflared, { mode: 0o755 });
        const helper = join(folder, "helper");
        writeFileSync(helper, helperOf(fake));
        chmodSync(helper, 0o755);
        const answer = spawnSync(helper, ["get"], { input: '{"uri":"https://cache.cocreiamo.com/bazel/1/ac/00"}', encoding: "utf8" });
        assert.equal(answer.status, 0);
        return JSON.parse(answer.stdout) as unknown;
    };
    assert.deepEqual(ask('#!/bin/sh\n[ "$1 $2" = "access token" ] && echo eyJ.token\n'), { headers: { "cf-access-token": ["eyJ.token"] } });
    assert.deepEqual(ask("#!/bin/sh\necho 'Unable to find token' >&2; exit 1\n"), {});
});
