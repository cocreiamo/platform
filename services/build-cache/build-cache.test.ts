import assert from "node:assert/strict";
import { test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import worker, { keyOf } from "./worker.ts";

const HASH = "ab".repeat(32);

/** The Worker on a bucket in memory, keyed as bazel-remote writes it in CI. */
function service(objects: Record<string, string>, application = "this-application") {
    const found = (key: string) => key in objects ? { size: Buffer.byteLength(objects[key]), body: new Blob([objects[key]]).stream() } : null;
    const env = {
        CACHE: { get: async (key: string) => found(key), head: async (key: string) => found(key) },
        ACCESS_TEAM: "https://team.example", ACCESS_APPLICATION: application,
    };
    return (path: string, init: RequestInit = {}) => (worker as unknown as { fetch(request: Request, env: unknown): Promise<Response> }).fetch(new Request(`https://cache.cocreiamo.com${path}`, init), env);
}

async function signer(t: { mock: { method: (object: object, name: string, implementation: () => unknown) => unknown } }) {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    t.mock.method(globalThis, "fetch", async () => Response.json({ keys: [{ ...(await exportJWK(publicKey)), kid: "1", alg: "RS256" }] }));
    return (audience: string, issuer = "https://team.example") => new SignJWT({ email: "a@cocreiamo.com" }).setProtectedHeader({ alg: "RS256", kid: "1" })
        .setIssuer(issuer).setAudience(audience).setExpirationTime("1m").sign(privateKey);
}

test("a blob is where bazel-remote writes it, under /bazel/ of the host, and nothing else is a blob", () => {
    assert.equal(keyOf(`/bazel/1499186167/cas/${HASH}`), `1499186167/bazel/cas/ab/${HASH}`);
    assert.equal(keyOf(`/bazel/7/ac/${HASH}`), `7/bazel/ac/ab/${HASH}`);
    for (const wrong of [`/7/cas/${HASH}`, `/7/ac/${HASH}`, `/other/7/cas/${HASH}`, `/bazel7/cas/${HASH}`, `/Bazel/7/cas/${HASH}`, `//bazel/7/cas/${HASH}`,
        `/bazel/7/cas.v2/${HASH}`, `/bazel/7/cas/${HASH.toUpperCase()}`, `/bazel/7/cas/${HASH}0`, `/bazel/x/cas/${HASH}`, `/bazel/0/cas/${HASH}`,
        `/bazel/7/../8/cas/${HASH}`, `/bazel/7/cas/${HASH}/`, "/bazel/7/cas/", "/bazel/", "/", `/bazel/7/raw/${HASH}`]) assert.equal(keyOf(wrong), undefined, wrong);
});

test("a person signed in through Access reads a blob of any repository, whole", async (t) => {
    const token = await signer(t);
    const call = service({ [`1/bazel/cas/ab/${HASH}`]: "the bytes", [`2/bazel/ac/ab/${HASH}`]: "a result" });
    const headers = { "Cf-Access-Jwt-Assertion": await token("this-application") };
    const blob = await call(`/bazel/1/cas/${HASH}`, { headers });
    assert.equal(blob.status, 200);
    assert.equal(await blob.text(), "the bytes");
    assert.equal(blob.headers.get("Content-Length"), "9");
    assert.equal(await (await call(`/bazel/2/ac/${HASH}`, { headers })).text(), "a result");
    const head = await call(`/bazel/1/cas/${HASH}`, { method: "HEAD", headers });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("Content-Length"), "9");
    assert.equal((await call(`/bazel/3/cas/${HASH}`, { headers })).status, 404, "a miss, which Bazel builds itself");
    assert.equal((await call(`/1/cas/${HASH}`, { headers })).status, 404, "the path without /bazel/ is no blob");
    assert.equal((await call(`/other/1/cas/${HASH}`, { headers })).status, 404, "another namespace of the host is not this Worker's");
});

test("nobody else reads, and nobody writes", async (t) => {
    const token = await signer(t);
    const call = service({ [`1/bazel/cas/ab/${HASH}`]: "the bytes" });
    const path = `/bazel/1/cas/${HASH}`;
    assert.equal((await call(path)).status, 403);
    assert.equal((await call(path, { headers: { "Cf-Access-Jwt-Assertion": "made.up.token" } })).status, 403);
    assert.equal((await call(path, { headers: { "Cf-Access-Jwt-Assertion": await token("another-application") } })).status, 403);
    assert.equal((await call(path, { headers: { "Cf-Access-Jwt-Assertion": await token("this-application", "https://other.example") } })).status, 403);
    const headers = { "Cf-Access-Jwt-Assertion": await token("this-application") };
    assert.equal((await call(path, { method: "PUT", body: "new", headers })).status, 403);
    assert.equal((await call(path, { method: "DELETE", headers })).status, 405);
});

test("without the tag of its Access application the Worker opens nothing", async (t) => {
    const token = await signer(t);
    const call = service({ [`1/bazel/cas/ab/${HASH}`]: "the bytes" }, "");
    assert.equal((await call(`/bazel/1/cas/${HASH}`, { headers: { "Cf-Access-Jwt-Assertion": await token("") } })).status, 403);
});
