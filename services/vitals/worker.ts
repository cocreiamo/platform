// Receives how fast the pages of a site are and which errors they have, and shows it to who may see it.
//   vitals.<domain>/vitals.js the script of the site, a file beside this Worker
//   vitals.<domain>/collect   open to every browser: it only takes
// On one host only, DASHBOARD, behind Cloudflare Access:
//   /dashboard              the sites that the person may see
//   /dashboard/<domain>     one of them
// A project gets its host with `vitals: {}` in its resources.yaml: no site is named here.
import { createRemoteJWKSet, jwtVerify } from "jose";
import { choice, page, type Fault, type Speed } from "./page.ts";
import { recordsOf } from "./records.ts";

interface Env {
    RECORDS: D1Database;
    SENDERS: RateLimit;
    /** https://<team>.cloudflareaccess.com, and the tag of the Access application. */
    ACCESS_TEAM: string;
    ACCESS_APPLICATION: string;
    /** The host that shows; the others only take. */
    DASHBOARD: string;
}

const DAY = 24 * 60 * 60 * 1000;
const KEPT_DAYS = 30;
const LARGEST = 64 * 1024;

async function collect(request: Request, env: Env, site: string): Promise<Response> {
    const headers = { "Access-Control-Allow-Origin": site, "Access-Control-Allow-Headers": "content-type, idempotency-key", "Access-Control-Allow-Methods": "POST", "Access-Control-Max-Age": "86400", Vary: "Origin" };
    const answer = (status: number) => new Response(null, { status, headers });
    if (request.headers.get("Origin") !== site) return new Response(null, { status: 403 });
    if (request.method === "OPTIONS") return answer(204);
    if (request.method !== "POST") return answer(405);
    // The address only limits how often one sender writes, and is not kept.
    if (!(await env.SENDERS.limit({ key: request.headers.get("CF-Connecting-IP") ?? "unknown" })).success) return answer(429);
    if (Number(request.headers.get("Content-Length") ?? LARGEST + 1) > LARGEST) return answer(413);
    const body = await request.text();
    if (body.length > LARGEST) return answer(413);
    let message: unknown;
    try {
        message = JSON.parse(body);
    } catch {
        return answer(400);
    }
    const insert = env.RECORDS.prepare("INSERT INTO records (time, site, kind, page, name, value, place, browser, mobile) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const rows = recordsOf(message, site).map((each) => insert.bind(Date.now(), site, each.kind, each.page, each.name, each.value, each.place, each.browser, each.mobile));
    if (rows.length > 0) await env.RECORDS.batch(rows);
    return answer(202);
}

/** Access stops strangers before this Worker; checked again here, so that a wrong setting there shows nothing. */
async function reader(request: Request, env: Env): Promise<string | undefined> {
    const token = request.headers.get("Cf-Access-Jwt-Assertion");
    if (!token || !env.ACCESS_TEAM || !env.ACCESS_APPLICATION) return undefined;
    try {
        const { payload } = await jwtVerify(token, createRemoteJWKSet(new URL(`${env.ACCESS_TEAM}/cdn-cgi/access/certs`)), { issuer: env.ACCESS_TEAM, audience: env.ACCESS_APPLICATION });
        return typeof payload.email === "string" ? payload.email.toLowerCase() : undefined;
    } catch {
        return undefined;
    }
}

/** The sites of a person: those given to it in the table `readers`, or all of them with "*". Nobody sees a site by default. */
async function sitesOf(email: string, env: Env): Promise<string[]> {
    const { results } = await env.RECORDS.prepare(`SELECT DISTINCT records.site AS site FROM records JOIN readers ON readers.site = '*' OR 'https://' || readers.site = records.site
        WHERE readers.email = ? ORDER BY site`).bind(email).run<{ site: string }>();
    return results.map(({ site }) => new URL(site).hostname);
}

const html = (text: string, status = 200) => new Response(text, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", "Referrer-Policy": "no-referrer" },
});

async function dashboard(request: Request, url: URL, env: Env): Promise<Response> {
    const email = await reader(request, env);
    if (!email) return new Response("Accesso riservato", { status: 403 });
    const sites = await sitesOf(email, env);
    const asked = url.pathname.slice("/dashboard/".length);
    if (!asked) return html(choice(sites));
    // The same answer for a site of others and for one that is not there.
    return sites.includes(asked) ? show(url, env, asked, sites) : new Response("Sito non trovato", { status: 404 });
}

async function show(url: URL, env: Env, name: string, sites: string[]): Promise<Response> {
    const days = Math.min(Math.max(Number.parseInt(url.searchParams.get("giorni") ?? "7", 10) || 7, 1), KEPT_DAYS);
    const since = Date.now() - days * DAY;
    const site = `https://${name}`;
    const [speeds, faults] = await env.RECORDS.batch([
        // The 75th percentile, as Google measures it.
        env.RECORDS.prepare(`SELECT page, name, visits, value FROM (SELECT page, name, value, row_number() OVER (PARTITION BY page, name ORDER BY value) AS place, count(*) OVER (PARTITION BY page, name) AS visits
            FROM records WHERE site = ? AND kind = 'speed' AND time > ?) WHERE place = (visits * 3 + 3) / 4 ORDER BY visits DESC LIMIT 500`).bind(site, since),
        env.RECORDS.prepare(`SELECT page, name, place, group_concat(DISTINCT browser) AS browsers, count(*) AS times, max(time) AS last
            FROM records WHERE site = ? AND kind = 'error' AND time > ? GROUP BY page, name, place ORDER BY last DESC LIMIT 200`).bind(site, since),
    ]);
    return html(page(name, sites, days, (speeds?.results ?? []) as unknown as Speed[], (faults?.results ?? []) as unknown as Fault[]));
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const site = `https://${url.hostname.replace(/^vitals\./, "")}`;
        if (url.pathname === "/collect") return collect(request, env, site);
        if (url.host !== env.DASHBOARD) return new Response(null, { status: 404 });
        if (url.pathname === "/") return Response.redirect(`${url.origin}/dashboard`, 302);
        return /^\/dashboard(\/|$)/.test(url.pathname) ? dashboard(request, url, env) : new Response(null, { status: 404 });
    },
    async scheduled(_, env) {
        await env.RECORDS.prepare("DELETE FROM records WHERE time < ?").bind(Date.now() - KEPT_DAYS * DAY).run();
    },
} satisfies ExportedHandler<Env>;
