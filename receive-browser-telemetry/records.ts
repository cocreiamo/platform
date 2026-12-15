// What is kept of a visit: how fast the page was and which errors it had. An allowlist: what is not named here is dropped.
// No address, no identifier of the visitor or of the visit, and no text of an error, which may hold what a person typed.

/** The measures of https://web.dev/articles/vitals, and the limit for "good" of each. CLS has no unit, the others are milliseconds. */
export const VITALS = { lcp: 2500, inp: 200, cls: 0.1, fcp: 1800, ttfb: 800 } as const;

export interface Record {
    kind: "speed" | "error";
    page: string;
    name: string;
    value: number | null;
    /** Where an error was thrown: file, line and column. */
    place: string | null;
    browser: string;
    mobile: number;
}

type Fields = { [name: string]: unknown };
const fields = (value: unknown): Fields => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value.slice(0, 50) : []);
const word = (value: unknown): string | undefined => (typeof value === "string" && /^[A-Za-z0-9_. -]{1,64}$/.test(value) ? value : undefined);
const whole = (value: unknown): number => (Number.isInteger(value) ? (value as number) : 0);

/** The path of an address of this site, without the query and the fragment. */
export function pathOf(address: unknown, site: string): string | undefined {
    if (typeof address !== "string" || !URL.canParse(address)) return undefined;
    const url = new URL(address);
    return url.origin === site ? url.pathname.slice(0, 200) : undefined;
}

export function recordsOf(message: unknown, site: string): Record[] {
    const { meta, measurements, exceptions } = fields(message);
    const page = pathOf(fields(fields(meta).page).url, site);
    if (!page) return [];
    const { name, mobile } = fields(fields(meta).browser);
    const visit = { page, browser: word(name) ?? "unknown", mobile: mobile === true ? 1 : 0 };
    const speed = list(measurements).flatMap((each) =>
        Object.entries(fields(fields(each).values))
            .filter(([measure, value]) => Object.hasOwn(VITALS, measure) && typeof value === "number" && value >= 0 && value < 600_000)
            .map(([measure, value]) => ({ ...visit, kind: "speed" as const, name: measure, value: value as number, place: null })),
    );
    const errors = list(exceptions).map((each) => {
        const { type, stacktrace } = fields(each);
        const { filename, lineno, colno } = fields(list(fields(stacktrace).frames)[0]);
        const file = pathOf(filename, site);
        return { ...visit, kind: "error" as const, name: word(type) ?? "Error", value: null, place: file ? `${file}:${whole(lineno)}:${whole(colno)}` : null };
    });
    return [...speed, ...errors].slice(0, 50);
}
