import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { recordsOf } from "./records.ts";
import worker from "./worker.ts";

const SITE = "https://example.com";
const visit = (more: object, url = `${SITE}/about/?email=a@b.it#top`) => ({ meta: { page: { url }, browser: { name: "Firefox", mobile: true }, session: { id: "abc" }, user: { email: "a@b.it" } }, ...more });
const lcp = (value: unknown) => ({ measurements: [{ type: "web-vitals", values: { lcp: value } }] });

/** The Worker with the real SQL, in memory. */
function service({ mayWrite = true } = {}) {
    const database = new DatabaseSync(":memory:");
    database.exec(readFileSync(join(import.meta.dirname, "schema.sql"), "utf8"));
    const prepare = (sql: string) => ({ bind: (...values: (string | number | null)[]) => ({ run: async () => ({ results: database.prepare(sql).all(...values) }) }) });
    const env = {
        RECORDS: { prepare, batch: (all: { run(): Promise<unknown> }[]) => Promise.all(all.map((each) => each.run())) },
        SENDERS: { limit: async () => ({ success: mayWrite }) },
        ACCESS_TEAM: "https://team.example", ACCESS_APPLICATION: "this-application", DASHBOARD: "vitals.example.com",
    };
    const call = (path: string, init?: RequestInit, host = "vitals.example.com") => (worker as unknown as { fetch(request: Request, env: unknown): Promise<Response> }).fetch(new Request(`https://${host}${path}`, init), env);
    const send = (body: string, origin = SITE) => call("/collect", { method: "POST", body, headers: { Origin: origin, "Content-Length": String(body.length) } });
    return { database, env, call, send, rows: () => database.prepare("SELECT * FROM records").all() };
}

test("keeps the speed and the place of an error, and nothing about the person", () => {
    const kept = recordsOf(visit({
        ...lcp(1234.5),
        exceptions: [{ type: "TypeError", value: "a@b.it is wrong", stacktrace: { frames: [{ filename: `${SITE}/assets/a.js?x=1`, lineno: 3, colno: 7, function: "f" }] } }],
        events: [{ name: "click" }], logs: [{ message: "a@b.it" }],
    }), SITE);
    assert.deepEqual(kept, [
        { page: "/about/", browser: "Firefox", mobile: 1, kind: "speed", name: "lcp", value: 1234.5, place: null },
        { page: "/about/", browser: "Firefox", mobile: 1, kind: "error", name: "TypeError", value: null, place: "/assets/a.js:3:7" },
    ]);
});
test("drops what is not of this site or makes no sense", () => {
    for (const wrong of [null, "text", [], {}, visit(lcp(1), "https://other.example/"), visit(lcp("fast")), visit(lcp(-1)), visit({ measurements: [{ values: { constructor: 1, secret: 2 } }] })]) {
        assert.deepEqual(recordsOf(wrong, SITE), []);
    }
});
test("takes only from its own site, in small pieces and not too often", async () => {
    const { call, send, rows } = service();
    assert.equal((await send(JSON.stringify(visit(lcp(900))))).status, 202);
    assert.equal(rows().length, 1);
    assert.equal((await send("{}", "https://other.example")).status, 403);
    assert.equal((await send("not JSON")).status, 400);
    assert.equal((await send("x".repeat(70_000))).status, 413);
    assert.equal((await call("/collect", { headers: { Origin: SITE } })).status, 405);
    const allowed = (await call("/collect", { method: "OPTIONS", headers: { Origin: SITE } })).headers;
    assert.equal(allowed.get("Access-Control-Allow-Origin"), SITE);
    assert.equal(allowed.get("Access-Control-Allow-Headers"), "content-type, idempotency-key", "a browser sends nothing when a header of the library is missing here");
    assert.equal((await service({ mayWrite: false }).send(JSON.stringify(visit(lcp(900))))).status, 429);
    assert.equal(rows().length, 1);
});
test("shows the page only to who Access let in", async (t) => {
    const { call, send, env, database } = service();
    database.exec("INSERT INTO readers VALUES ('all@example.net', '*'), ('client@example.net', 'example.com'), ('other@example.net', 'other.example')");
    for (const value of [100, 200, 300, 4000]) await send(JSON.stringify(visit(lcp(value))));
    await send(JSON.stringify(visit({ exceptions: [{ type: "TypeError" }] })));
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    t.mock.method(globalThis, "fetch", async () => Response.json({ keys: [{ ...(await exportJWK(publicKey)), kid: "1", alg: "RS256" }] }));
    const token = (audience: string, email = "all@example.net") => new SignJWT({ email }).setProtectedHeader({ alg: "RS256", kid: "1" }).setIssuer(env.ACCESS_TEAM).setAudience(audience).setExpirationTime("1m").sign(privateKey);
    const open = async (given?: string, path = "/dashboard/example.com", host?: string) => call(path, given ? { headers: { "Cf-Access-Jwt-Assertion": given } } : {}, host);
    assert.equal((await open()).status, 403);
    assert.equal((await open("made.up.token")).status, 403);
    assert.equal((await open(await token("another-application"))).status, 403);
    const answer = await open(await token("this-application"));
    assert.equal(answer.status, 200);
    const text = await answer.text();
    assert.match(text, /\/about\/.*300 ms/s, "three visits out of four");
    assert.match(text, /TypeError/);
    assert.equal((await open(await token("this-application", "Client@example.net"))).status, 200, "a client sees its own site");
    for (const email of ["other@example.net", "stranger@example.net"]) {
        const own = await token("this-application", email);
        assert.equal((await open(own)).status, 404, "and nobody the site of others");
        assert.doesNotMatch(await (await open(own, "/dashboard")).text(), /example\.com/);
    }
    assert.match(await (await open(await token("this-application"), "/dashboard")).text(), /\/dashboard\/example\.com/);
    assert.equal((await open(await token("this-application"), "/dashboard/example.com", "vitals.other.example")).status, 404, "the other hosts only take");
    env.ACCESS_APPLICATION = "";
    assert.equal((await open(await token("this-application"))).status, 403, "without its settings it shows nothing");
});
test("deletes after 30 days", async () => {
    const { database, env, rows } = service();
    const add = database.prepare("INSERT INTO records VALUES (?, 's', 'error', '/', 'E', NULL, NULL, 'b', 0)");
    const day = 86_400_000;
    add.run(Date.now() - 31 * day);
    add.run(Date.now() - 29 * day);
    await (worker as unknown as { scheduled(event: unknown, env: unknown): Promise<void> }).scheduled({}, env);
    assert.equal(rows().length, 1);
});
