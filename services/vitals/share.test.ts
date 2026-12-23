import assert from "node:assert/strict";
import { test } from "node:test";
import { GROUP, type Reader, readersOf, share } from "./share.ts";

const OPERATORS = "[Us@ours.example]";
const CLIENT = "domains: [a.example, b.example]\nvitals-readers: [client@a.example]";

test("the readers of a client see its sites only, and the operators see all", () => {
    assert.deepEqual(readersOf({ client: CLIENT, quiet: "domains: [c.example]" }, OPERATORS), [
        { email: "us@ours.example", site: "*" },
        { email: "client@a.example", site: "a.example" },
        { email: "client@a.example", site: "b.example" },
    ]);
});

test("refuses a list that is wrong, or that would leave us out", () => {
    assert.throws(() => readersOf({ client: "domains: [a.example]\nvitals-readers: [nobody]" }, OPERATORS), /not an e-mail/);
    assert.throws(() => readersOf({ client: "domains: a.example" }, OPERATORS), /lists/);
    assert.throws(() => readersOf({ client: CLIENT }, "[]"), /nobody would see/);
    assert.throws(() => readersOf({ client: CLIENT }, ""), /nobody would see/);
    assert.throws(() => readersOf({}, "[not-an-address]"), /not an e-mail/);
});

/** A Cloudflare that answers from here and records what it was asked. */
function cloudflare(groups: object[], refuse = "", times = Infinity) {
    const asked: { method: string; path: string; body?: { batch?: { sql: string; params?: string[] }[]; include?: object[] } }[] = [];
    const send = (async (url: string, init: RequestInit) => {
        const path = url.split("/accounts/account/")[1];
        asked.push({ method: init.method!, path, ...(init.body && { body: JSON.parse(String(init.body)) }) });
        if (refuse && path.startsWith(refuse) && times-- > 0) return Response.json({ success: false, errors: [{ message: "Not allowed" }] }, { status: 403 });
        return Response.json({ success: true, result: path.startsWith("d1/database?") ? [{ uuid: "db", name: "browser-telemetry" }] : path.startsWith("access/groups?") ? groups : {} });
    }) as unknown as typeof fetch;
    return { asked, send };
}
const readers: Reader[] = [{ email: "client@a.example", site: "a.example" }, { email: "client@a.example", site: "b.example" }];

test("gives the sites, then lets the person in once", async () => {
    const { asked, send } = cloudflare([{ id: "1", name: "another" }, { id: "2", name: GROUP }]);
    await share(readers, "account", "token", send);
    const query = asked.find(({ path }) => path === "d1/database/db/query")!;
    assert.equal(query.body!.batch!.length, 3);
    assert.deepEqual(query.body!.batch![1].params, ["client@a.example", "a.example"]);
    const last = asked.at(-1)!;
    assert.deepEqual([last.method, last.path], ["PUT", "access/groups/2"], "only our own group");
    assert.deepEqual(last.body!.include, [{ email: { email: "client@a.example" } }]);
});

test("makes the group the first time", async () => {
    const { asked, send } = cloudflare([]);
    await share(readers, "account", "token", send);
    assert.deepEqual([asked.at(-1)!.method, asked.at(-1)!.path], ["POST", "access/groups"]);
});

test("stops at the first refusal and says why", async () => {
    const { asked, send } = cloudflare([], "d1/database/db");
    await assert.rejects(share(readers, "account", "token", send, 0), /refused POST .*Not allowed/);
    assert.ok(!asked.some(({ path }) => path.startsWith("access")));
});

test("waits for a token that Cloudflare does not honor yet", async () => {
    const { asked, send } = cloudflare([], "d1/database?", 2);
    await share(readers, "account", "token", send, 0);
    assert.equal(asked.filter(({ path }) => path.startsWith("d1/database?")).length, 3);
    assert.equal(asked.at(-1)!.path, "access/groups");
});
