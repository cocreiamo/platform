import { DurableObject } from "cloudflare:workers";
import { mayBeOurs } from "./filter.ts";

interface Env {
    OCTO_STS: DurableObjectNamespace<OctoSts>;
    STS_DOMAIN: string;
    GITHUB_OWNER_ID: string;
    POLICY_REPOSITORY: string;
    GITHUB_APP_ID: string;
    GITHUB_APP_PRIVATE_KEY: string;
}

const PORT = 8080;
const IDLE_MS_BEFORE_SLEEP = 60_000;

export class OctoSts extends DurableObject<Env> {
    private starting: Promise<void> | undefined;

    async fetch(request: Request): Promise<Response> {
        // Requests that arrive together share one start.
        this.starting ??= this.startAndWait().finally(() => {
            this.starting = undefined;
        });
        await this.starting;
        const url = new URL(request.url);
        return this.ctx.container!.getTcpPort(PORT).fetch(new Request(`http://container${url.pathname}${url.search}`, request));
    }

    private async startAndWait(): Promise<void> {
        const container = this.ctx.container!;
        if (!container.running) {
            if (!this.env.GITHUB_APP_ID || !this.env.GITHUB_APP_PRIVATE_KEY) throw new Error("The GitHub App is missing: run `mise run services:github-credential-broker:create-app`");
            container.start({
                // The one image of the container, under the name that wrangler.jsonc gives it.
                image: container.images.base!,
                instance: "lite",
                // It reads the trust policies and asks for the tokens at api.github.com.
                enableInternet: true,
                env: {
                    PORT: String(PORT),
                    METRICS: "false",
                    STS_DOMAIN: this.env.STS_DOMAIN,
                    ORG_POLICY_REPO: this.env.POLICY_REPOSITORY,
                    GITHUB_APP_IDS: this.env.GITHUB_APP_ID,
                    APP_SECRET_CERTIFICATE_ENV_VAR: this.env.GITHUB_APP_PRIVATE_KEY,
                    OCTOSTS_ALLOWED_ISSUERS: "https://token.actions.githubusercontent.com",
                    OCTOSTS_OIDC_BLOCK_PRIVATE_IPS: "true",
                },
            });
        }
        await container.setInactivityTimeout(IDLE_MS_BEFORE_SLEEP);
        let lastError: unknown;
        for (let attempt = 0; attempt < 300; attempt++) {
            try {
                const response = await container.getTcpPort(PORT).fetch("http://container/", { signal: AbortSignal.timeout(1000) });
                await response.body?.cancel();
                if (response.ok) return;
                lastError = new Error(`/ answered ${response.status}`);
            } catch (error) {
                lastError = error;
            }
            await scheduler.wait(100);
        }
        throw new Error(`Octo STS did not become ready on port ${PORT}`, { cause: lastError });
    }
}

export default {
    async fetch(request: Request, env: Env): Promise<Response> {
        if (!mayBeOurs(request, env.GITHUB_OWNER_ID)) return new Response("Only jobs of the organization may ask for a token\n", { status: 403 });
        return env.OCTO_STS.getByName("the-only-one").fetch(request);
    },
} satisfies ExportedHandler<Env>;
