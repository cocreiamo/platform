// The sites that the status page watches. They are not in this repository, which is public: the repository that
// publishes the page lists them in its status.yaml, one line each, from the name of the check to the address it visits:
//
//   rossi-www: https://rossi.example/
//
// The history of a site is kept under the name of its check: with another name it starts again.
import { parse } from "yaml";
import { Failure } from "../../lib/task.ts";

export interface Site {
    id: string;
    /** What the page and the alerts call it: the host of its address. */
    name: string;
    url: string;
}

const ID = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/** Checks a status.yaml and gives its sites. A list that was not read must not empty the page. */
export function sitesOf(text: string): Site[] {
    let listed: unknown;
    try {
        listed = parse(text);
    } catch (error) {
        throw new Failure(`status.yaml is not right: ${(error as Error).message.split("\n")[0]}`);
    }
    if (listed === null || typeof listed !== "object" || Array.isArray(listed) || Object.keys(listed).length === 0) {
        throw new Failure("status.yaml is not right: it lists one site at least, each as `name: https://address/`");
    }
    const problems: string[] = [];
    const sites = Object.entries(listed).map(([id, address]) => {
        if (!ID.test(id)) problems.push(`"${id}" is not the name of a check: lower case, digits and hyphens`);
        const url = typeof address === "string" && URL.canParse(address) ? new URL(address) : undefined;
        // A password in an address would be shown to every visitor of the page.
        if (url?.protocol !== "https:" || url.username !== "" || url.password !== "") problems.push(`${id}: "${address}" is not an https address`);
        return { id, name: url?.hostname ?? "", url: String(address) };
    });
    if (problems.length > 0) throw new Failure(`status.yaml is not right:\n${problems.map((each) => `  - ${each}`).join("\n")}`);
    return sites;
}
