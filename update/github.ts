import { Failure } from "../lib/task.ts";

export type Ask = <T = any>(method: string, path: string, body?: unknown) => Promise<{ status: number; body: T }>;

/** Asks the API of GitHub. The caller reads the status, or leaves it to `expect`. */
export function github(token: string, send: typeof fetch = fetch): Ask {
    return async (method, path, body) => {
        const answer = await send(`https://api.github.com/${path}`, {
            method,
            headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "x-github-api-version": "2022-11-28" },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        const text = await answer.text();
        return { status: answer.status, body: text ? JSON.parse(text) : undefined };
    };
}

/** The body, when GitHub accepted the request. */
export async function expect<T = any>(answer: Promise<{ status: number; body: T }>, what: string): Promise<T> {
    const { status, body } = await answer;
    if (status >= 300) throw new Failure(`${what}: GitHub answered ${status} ${(body as { message?: string })?.message ?? ""}`.trim());
    return body;
}
