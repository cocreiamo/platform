// Who sees the telemetry of which site, from the files of the clients and the list of those who run the service:
//
//   clients/<repository>.yaml      domains: [example.com]
//                                  vitals-readers: [someone@example.com]
//   operators.yaml                 [us@our.example]
//
// It changes two things: the table `readers` of receive-browser-telemetry, which says which sites a person sees, and the
// Access group that the policy of the dashboard lets in. Being in one only shows nothing.
import { setTimeout as sleep } from "node:timers/promises";
import { parse } from "yaml";
import { Failure } from "../lib/task.ts";

const DATABASE = "browser-telemetry";
export const GROUP = "telemetry-readers";
const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]+$/;

export interface Reader {
    email: string;
    site: string;
}

function address(value: unknown, where: string): string {
    const email = String(value).toLowerCase();
    if (!EMAIL.test(email)) throw new Failure(`${where}: "${value}" is not an e-mail address`);
    return email;
}

/** The readers of a client see its domains. The operators look after every site, and see all. */
export function readersOf(clients: Record<string, string>, operators: string): Reader[] {
    const all: unknown = parse(operators);
    // A file that was not read looks like a company with nobody in it.
    if (!Array.isArray(all) || all.length === 0) throw new Failure("operators.yaml: nobody would see every site any more");
    const ours = all.map((person) => ({ email: address(person, "operators.yaml"), site: "*" }));
    const theirs = Object.entries(clients).flatMap(([client, file]) => {
        const { domains, "vitals-readers": people = [] } = parse(file) as { domains?: unknown; "vitals-readers"?: unknown };
        if (!Array.isArray(domains) || !Array.isArray(people)) throw new Failure(`${client}: domains and vitals-readers are lists`);
        return people.flatMap((person) => domains.map((site) => ({ email: address(person, client), site: String(site) })));
    });
    return [...ours, ...theirs];
}

/** Brings Cloudflare in step with the list. Who leaves the list loses the sites first. */
export async function share(readers: Reader[], account: string, token: string, send: typeof fetch = fetch, pause = 3000): Promise<void> {
    async function call<Result>(method: string, path: string, body?: object, attempts = 5): Promise<Result> {
        const response = await send(`https://api.cloudflare.com/client/v4/accounts/${account}/${path}`, {
            method,
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            ...(body && { body: JSON.stringify(body) }),
        });
        const answer = (await response.json().catch(() => ({}))) as { success?: boolean; errors?: { message: string }[]; result: Result };
        // Cloudflare takes a few seconds to honor a new token. What it refused, it did not do: asking again is safe.
        if ([401, 403].includes(response.status) && attempts > 1) {
            await sleep(pause);
            return call(method, path, body, attempts - 1);
        }
        if (!response.ok || !answer.success) throw new Failure(`Cloudflare refused ${method} ${path.split("?")[0]}: ${answer.errors?.map(({ message }) => message).join(", ") || response.status}`);
        return answer.result;
    }

    const databases = await call<{ uuid: string; name: string }[]>("GET", `d1/database?name=${DATABASE}`);
    const database = databases.find(({ name }) => name === DATABASE);
    if (!database) throw new Failure(`There is no database ${DATABASE}`);
    // One batch is one transaction: nobody is left out half way.
    await call("POST", `d1/database/${database.uuid}/query`, {
        batch: [{ sql: "DELETE FROM readers" }, ...readers.map(({ email, site }) => ({ sql: "INSERT OR IGNORE INTO readers (email, site) VALUES (?, ?)", params: [email, site] }))],
    });

    const group = { name: GROUP, include: [...new Set(readers.map(({ email }) => email))].map((email) => ({ email: { email } })) };
    const groups = await call<{ id: string; name: string }[]>("GET", `access/groups?name=${GROUP}`);
    const existing = groups.find(({ name }) => name === GROUP);
    await (existing ? call("PUT", `access/groups/${existing.id}`, group) : call("POST", "access/groups", group));
}
