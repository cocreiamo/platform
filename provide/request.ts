import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { parseDocument } from "yaml";
import { Failure } from "../lib/task.ts";

/**
 * The repository that asks, as GitHub gives it to the job. Its number is the repository: it names the state, and
 * through the state it says whose a record is. Its name can change, so it decides nothing: it is written beside the
 * number in the mark of a record, for the people who read it.
 */
export interface Project {
    id: string;
    /** With its owner, as in GITHUB_REPOSITORY: cocreiamo/example. */
    name: string;
}

/** For each component, the ids of what its state holds: see `heldIn` of state.ts. */
export type Held = Readonly<Record<string, readonly string[]>>;

const schema = JSON.parse(readFileSync(join(import.meta.dirname, "resources.schema.json"), "utf8")) as object;
const matches = new Ajv2020({ allErrors: true }).compile(schema);

/** Every text in the values: Atmos runs what starts with "!" and fills what is between braces, also inside a text. */
function texts(value: unknown): string[] {
    if (typeof value === "string") return [value];
    if (value === null || typeof value !== "object") return [];
    return Object.entries(value).flatMap(([name, each]) => [name, ...texts(each)]);
}

export interface Declaration {
    domain: { name: string };
    vitals?: object;
    verify?: { "also-allow-licenses"?: string[] };
    publish?: { site?: { "built-files": string; worker: string }; "wordpress-theme"?: { "built-files": string } };
    hosting?: { address: string; "host-key": string };
    "back-up"?: { wordpress?: object };
    "tag-manager"?: object;
    /** What a plan may destroy: destroys.ts. */
    destroys?: string[];
}

/** Checks a resources.yaml and gives what it declares. Only values go through, never instructions. */
export function declarationOf(text: string): Declaration {
    const document = parseDocument(text);
    const problems = [...document.errors, ...document.warnings].map((problem) => problem.message);
    const request: unknown = problems.length > 0 ? undefined : document.toJS();
    if (problems.length === 0 && !matches(request)) {
        for (const { instancePath, message, params } of matches.errors ?? []) {
            const detail = params["additionalProperty"] ?? params["allowedValues"] ?? params["allowedValue"];
            problems.push(`${instancePath.slice(1).replaceAll("/", ".") || "the file"}: ${message}${detail === undefined ? "" : ` (${[detail].flat().join(", ")})`}`);
        }
    }
    if (problems.length === 0 && texts(request).some((each) => each.startsWith("!") || each.includes("{{"))) {
        problems.push('a value cannot start with "!" or contain "{{"');
    }
    const declared = request as Declaration;
    // What reaches a WordPress needs to know where it lives.
    if (problems.length === 0 && (declared.publish?.["wordpress-theme"] || declared["back-up"]?.wordpress) && !declared.hosting) problems.push("hosting: a WordPress theme or backup needs it");
    // Nothing is planned from a file that is missing, empty or wrong: to OpenTofu it would look like "delete everything".
    if (problems.length > 0) throw new Failure(`resources.yaml is not right:\n${problems.map((each) => `  - ${each}`).join("\n")}`);
    return declared;
}

/**
 * Writes what a resources.yaml declares as a stack of Atmos. A component that `held` does not name holds nothing: it
 * then refuses every record that is online already, and can make new ones only.
 */
export function stackOf(text: string, project: Project, held: Held): object {
    if (!/^\d+$/.test(project.id)) throw new Failure("GitHub gives the number of the repository");
    // Also what keeps an instruction for Atmos out of the name: see `texts`.
    if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(project.name)) throw new Failure("GitHub gives the name of the repository as owner/name");
    const { domain, vitals } = declarationOf(text);
    // Vitals is always there, on or off: taking it out of the file takes it away, and the pull request shows it.
    const components = { domain, vitals: { name: domain.name, enabled: vitals !== undefined } };
    return {
        terraform: {
            backend_type: "s3",
            backend: {
                s3: {
                    bucket: "resources-state",
                    region: "auto",
                    use_lockfile: true,
                    use_path_style: true,
                    skip_credentials_validation: true,
                    skip_metadata_api_check: true,
                    skip_region_validation: true,
                    skip_requesting_account_id: true,
                    skip_s3_checksum: true,
                },
            },
        },
        components: {
            terraform: Object.fromEntries(
                Object.entries(components).map(([name, values]) => [
                    name,
                    // One state for each component, in the folder of the repository: its credential opens no other.
                    // The folder is the number. The name goes to the mark of a record and nowhere else.
                    { vars: { ...values, repository: project.id, repository_name: project.name, held: [...(held[name] ?? [])].sort() }, backend: { s3: { key: `${project.id}/${name}.tfstate` } } },
                ]),
            ),
        },
    };
}
