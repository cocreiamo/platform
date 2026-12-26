// Run by `mise run services:github-credential-broker:create-app`, once, signed in with `wrangler login`.
// Creates the one GitHub App of the organization and hands its key to the Worker, without showing or saving it.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { run } from "../../lib/run.ts";
import { WRANGLER } from "../../lib/wrangler.ts";

const ORGANIZATION = "cocreiamo";
const PORT = 3456;
const state = randomUUID();
const manifest = {
    name: "cocreiamo-credential-broker",
    url: "https://github.com/cocreiamo/platform/tree/main/services/github-credential-broker",
    description: "Octo STS: gives jobs GitHub tokens of one hour, by the rules written in git",
    public: false,
    redirect_url: `http://localhost:${PORT}/created`,
    hook_attributes: { url: "https://github-credential-broker.cocreiamo.workers.dev/webhook", active: false },
    // The most any job could ever be given. What each one gets is in .github/chainguard of cocreiamo/organization.
    default_permissions: {
        administration: "read",
        checks: "write",
        contents: "write",
        issues: "write",
        metadata: "read",
        pull_requests: "write",
        statuses: "write",
        vulnerability_alerts: "read",
        workflows: "write",
    },
    default_events: [],
};

function put(name: string, value: string): void {
    run(WRANGLER, ["secret", "put", name, "--config", "services/github-credential-broker/wrangler.jsonc"], { input: value });
}

const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", `http://localhost:${PORT}`);
    if (url.pathname === "/") {
        const value = JSON.stringify(manifest).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
        response.setHeader("Content-Type", "text/html; charset=utf-8");
        response.end(`<form action="https://github.com/organizations/${ORGANIZATION}/settings/apps/new?state=${state}" method="post">
            <input type="hidden" name="manifest" value="${value}"><button autofocus>Vai a GitHub e crea l'app</button></form>`);
        return;
    }
    if (url.pathname !== "/created" || url.searchParams.get("state") !== state) {
        response.statusCode = 404;
        response.end();
        return;
    }
    try {
        const code = encodeURIComponent(url.searchParams.get("code") ?? "");
        const answer = await fetch(`https://api.github.com/app-manifests/${code}/conversions`, {
            method: "POST",
            headers: { Accept: "application/vnd.github+json" },
        });
        if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
        const app = (await answer.json()) as { id: number; slug: string; pem: string; html_url: string };
        put("GITHUB_APP_PRIVATE_KEY", app.pem);
        put("GITHUB_APP_ID", String(app.id));
        console.log(`App ${app.slug} (${app.id}) created, key saved in the Worker`);
        response.statusCode = 302;
        response.setHeader("Location", `${app.html_url}/installations/new`);
        response.end();
    } catch (error) {
        const { message } = error as Error;
        console.error(message);
        response.statusCode = 500;
        response.end(message);
    }
    server.close();
});
server.listen(PORT, "127.0.0.1", () => console.log(`Open http://localhost:${PORT}`));
