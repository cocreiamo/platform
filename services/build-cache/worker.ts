// The shared build cache, read only, for the Bazel of a person: Bazel's HTTP cache protocol
// (https://bazel.build/remote/caching#http-caching) on the bucket build-cache, behind Cloudflare Access. It answers the
// namespace /bazel/ of cache.cocreiamo.com, the host of the caches for people (its route is in wrangler.jsonc):
//   GET or HEAD /bazel/<repository id>/ac/<sha256>    a result of an action
//   GET or HEAD /bazel/<repository id>/cas/<sha256>   a file, by the checksum of its content
// Any other path is not found.
// CI writes the bucket through bazel-remote (cache/), under <repository id>/bazel/<ac|cas>/<first two>/<sha256>,
// its blobs as they are (--storage_mode uncompressed). Everyone who passes Access reads every repository: the founder's choice.
import { createRemoteJWKSet, jwtVerify } from "jose";

interface Env {
    CACHE: R2Bucket;
    /** https://<team>.cloudflareaccess.com, and the tag (aud) of the Access application of this host. */
    ACCESS_TEAM: string;
    ACCESS_APPLICATION: string;
}

const PATH = /^\/bazel\/(?<id>[1-9][0-9]{0,19})\/(?<kind>ac|cas)\/(?<hash>[a-f0-9]{64})$/;

/** Where bazel-remote keeps a blob in the bucket (objectKeyV1 of cache/s3proxy/s3proxy.go, bazel-remote 2.6.4). */
export function keyOf(path: string): string | undefined {
    const match = PATH.exec(path);
    if (!match?.groups) return undefined;
    const { id, kind, hash } = match.groups;
    if (hash === undefined) return undefined;
    return `${id}/bazel/${kind}/${hash.slice(0, 2)}/${hash}`;
}

/** Access stops strangers before this Worker; checked again here, so that a wrong setting there opens nothing. */
async function allowed(request: Request, env: Env): Promise<boolean> {
    const token = request.headers.get("Cf-Access-Jwt-Assertion");
    if (!token || !env.ACCESS_TEAM || !env.ACCESS_APPLICATION) return false;
    try {
        await jwtVerify(token, createRemoteJWKSet(new URL(`${env.ACCESS_TEAM}/cdn-cgi/access/certs`)), { issuer: env.ACCESS_TEAM, audience: env.ACCESS_APPLICATION });
        return true;
    } catch {
        return false;
    }
}

export default {
    async fetch(request: Request, env: Env): Promise<Response> {
        if (!(await allowed(request, env))) return new Response("Forbidden", { status: 403 });
        // Only CI writes, through its own credentials: Bazel takes a refused upload as a miss and goes on.
        if (request.method === "PUT") return new Response("Read only", { status: 403 });
        if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
        const key = keyOf(new URL(request.url).pathname);
        if (!key) return new Response("Not found", { status: 404 });
        const headers = { "Content-Type": "application/octet-stream", "Cache-Control": "private, no-store" };
        if (request.method === "HEAD") {
            const found = await env.CACHE.head(key);
            return found ? new Response(null, { headers: { ...headers, "Content-Length": String(found.size) } }) : new Response(null, { status: 404 });
        }
        const found = await env.CACHE.get(key);
        return found ? new Response(found.body, { headers: { ...headers, "Content-Length": String(found.size) } }) : new Response("Not found", { status: 404 });
    },
};
