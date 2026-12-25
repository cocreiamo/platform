import { DurableObject } from "cloudflare:workers";
import { environmentOf, serverFor, type Server } from "./servers.ts";

interface Env {
    TAGGING: DurableObjectNamespace<TaggingServer>;
    PREVIEW: DurableObjectNamespace<PreviewServer>;
    /** In the Secrets Store of the account: read when a container starts. */
    CONTAINER_CONFIGURATION: { get(): Promise<string> };
    PREVIEW_HOSTNAME: string;
    IDLE_SECONDS_BEFORE_SLEEP: string;
}

const PORT = 8080;

abstract class ServerContainer extends DurableObject<Env> {
    protected abstract readonly server: Server;
    private starting: Promise<void> | undefined;

    async fetch(request: Request): Promise<Response> {
        // Requests that arrive together share one start.
        this.starting ??= this.startAndWait().finally(() => {
            this.starting = undefined;
        });
        await this.starting;
        const url = new URL(request.url);
        url.protocol = "http:";
        url.host = "container";
        const forwarded = new Request(url, request);
        // The tagging server reads the original host to build its URLs.
        forwarded.headers.set("x-forwarded-host", new URL(request.url).host);
        forwarded.headers.set("x-forwarded-proto", "https");
        return this.ctx.container!.getTcpPort(PORT).fetch(forwarded);
    }

    private async startAndWait(): Promise<void> {
        const container = this.ctx.container!;
        if (!container.running) {
            const configuration = await this.env.CONTAINER_CONFIGURATION.get();
            container.start({
                // The one image of the container, under the name that tag-manager.ts gives it.
                image: container.images.base!,
                instance: "basic",
                // It downloads its configuration from Google and forwards the measurements.
                enableInternet: true,
                env: environmentOf(this.server, configuration, this.env.PREVIEW_HOSTNAME),
            });
        }
        await container.setInactivityTimeout(Number(this.env.IDLE_SECONDS_BEFORE_SLEEP) * 1000);
        const port = container.getTcpPort(PORT);
        let lastError: unknown;
        for (let attempt = 0; attempt < 150; attempt++) {
            try {
                const response = await port.fetch("http://container/healthz", { signal: AbortSignal.timeout(1000) });
                await response.body?.cancel();
                if (response.ok) return;
                lastError = new Error(`/healthz answered ${response.status}`);
            } catch (error) {
                lastError = error;
            }
            await scheduler.wait(100);
        }
        throw new Error(`The ${this.server} server did not become ready on port ${PORT}`, { cause: lastError });
    }
}

export class TaggingServer extends ServerContainer {
    protected readonly server = "tagging";
}

export class PreviewServer extends ServerContainer {
    protected readonly server = "preview";
}

export default {
    fetch(request: Request, env: Env): Promise<Response> {
        const server = serverFor(new URL(request.url).hostname, env.PREVIEW_HOSTNAME);
        const namespace = server === "preview" ? env.PREVIEW : env.TAGGING;
        return namespace.getByName("the-only-one").fetch(request);
    },
} satisfies ExportedHandler<Env>;
