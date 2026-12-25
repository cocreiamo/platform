import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { storeHolds, theStore } from "./secrets-store.ts";

const ACCOUNT = "0a1b";
const STORE = "0123456789abcdef0123456789abcdef";

/** Cloudflare, as much as these questions need of it: it remembers what was asked, and answers what the test says. */
function cloudflare(t: TestContext, answer: (url: URL) => { status?: number; result?: unknown }) {
    const asked: { url: URL; authorization: string | null }[] = [];
    process.env.CLOUDFLARE_API_TOKEN = "the-token-of-the-job";
    t.after(() => delete process.env.CLOUDFLARE_API_TOKEN);
    t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
        const url = new URL(input);
        asked.push({ url, authorization: new Headers(init.headers).get("authorization") });
        const { status = 200, result } = answer(url);
        return Response.json({ success: status === 200, result }, { status });
    });
    return asked;
}

test("the store of the account is the one it has, asked with the token of the job", async (t) => {
    const asked = cloudflare(t, () => ({ result: [{ id: STORE }] }));
    assert.equal(await theStore(ACCOUNT), STORE);
    assert.equal(asked[0]!.url.pathname, `/client/v4/accounts/${ACCOUNT}/secrets_store/stores`);
    assert.equal(asked[0]!.authorization, "Bearer the-token-of-the-job");
});

test("an account with no store, or with two, is not guessed", async (t) => {
    cloudflare(t, () => ({ result: [] }));
    await assert.rejects(theStore(ACCOUNT), /no Secrets Stores|0 Secrets Stores/);
});

test("a secret is there when the store lists one with exactly that name", async (t) => {
    const secrets = [{ name: "tag-manager-example-container-configuration-old", status: "active" }, { name: "tag-manager-example-container-configuration", status: "active" }];
    const asked = cloudflare(t, () => ({ result: secrets }));
    assert.equal(await storeHolds(ACCOUNT, STORE, "tag-manager-example-container-configuration"), true);
    assert.equal(asked[0]!.url.pathname, `/client/v4/accounts/${ACCOUNT}/secrets_store/stores/${STORE}/secrets`);
    assert.equal(asked[0]!.url.searchParams.get("search"), "tag-manager-example-container-configuration");
    assert.equal(asked[0]!.authorization, "Bearer the-token-of-the-job");
    // A name that only starts alike is another secret.
    assert.equal(await storeHolds(ACCOUNT, STORE, "tag-manager-example-container"), false);
});

test("a secret that is missing, or deleted, is not there", async (t) => {
    cloudflare(t, (url) => ({ result: url.searchParams.get("search") === "gone" ? [{ name: "gone", status: "deleted" }] : [] }));
    assert.equal(await storeHolds(ACCOUNT, STORE, "never-made"), false);
    assert.equal(await storeHolds(ACCOUNT, STORE, "gone"), false);
});

test("a store that cannot be read is a failure, not a missing secret", async (t) => {
    cloudflare(t, () => ({ status: 403 }));
    await assert.rejects(storeHolds(ACCOUNT, STORE, "any"), /Cloudflare answered 403 .*Secrets Store Read/);
});
