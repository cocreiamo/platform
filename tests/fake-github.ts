import type { Ask } from "../lib/github.ts";

/** Answers from a table and remembers what was asked. An entry is `[status, body]`; what is not there is a 404. */
export function fakeGitHub(answers: Record<string, [number, unknown]>) {
    const asked: string[] = [];
    const ask: Ask = async (method, path, body) => {
        asked.push(`${method} ${path}${body === undefined ? "" : ` ${JSON.stringify(body)}`}`);
        const [status, answer] = answers[`${method} ${path}`] ?? [404, { message: "Not Found" }];
        return { status, body: answer as any };
    };
    return { ask, asked, writes: () => asked.filter((each) => !each.startsWith("GET")) };
}
