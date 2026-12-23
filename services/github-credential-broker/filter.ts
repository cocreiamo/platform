// Keeps strangers from waking the container. It reads the token without checking its signature,
// so it proves nothing: Octo STS does the checking.
export function mayBeOurs(request: Request, ownerId: string): boolean {
    if (new URL(request.url).pathname !== "/sts/exchange") return false;
    const payload = request.headers.get("authorization")?.match(/^Bearer [\w-]+\.([\w-]+)\.[\w-]+$/i)?.[1];
    if (!payload) return false;
    try {
        const claims: unknown = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
        if (typeof claims !== "object" || claims === null) return false;
        const { iss, repository_owner_id } = claims as Record<string, unknown>;
        return iss === "https://token.actions.githubusercontent.com" && repository_owner_id === ownerId;
    } catch {
        return false;
    }
}
