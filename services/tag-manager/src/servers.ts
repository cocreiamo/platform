// Which of the two servers answers a request, and what each one is started with.

export type Server = "tagging" | "preview";

/** The preview server answers on its own hostname; every other hostname reaches the tagging server. */
export function serverFor(hostname: string, previewHostname: string): Server {
    return hostname.toLowerCase() === previewHostname.toLowerCase() ? "preview" : "tagging";
}

/** The environment of the container, as Google documents it for a server you provision yourself. */
export function environmentOf(server: Server, containerConfig: string, previewHostname: string): Record<string, string> {
    if (!containerConfig) throw new Error("The container configuration is empty: copy it from Tag Manager, Admin, Container settings, Manually provision tagging server, into the Secrets Store");
    if (server === "preview") return { CONTAINER_CONFIG: containerConfig, RUN_AS_PREVIEW_SERVER: "true" };
    return { CONTAINER_CONFIG: containerConfig, PREVIEW_SERVER_URL: `https://${previewHostname}` };
}
