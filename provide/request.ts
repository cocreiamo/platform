import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { parseDocument } from "yaml";
import { Failure } from "../lib/task.ts";

export interface Project {
    /** The repository and its number, as GitHub gives them to the job. */
    repository: string;
    id: string;
}

const schema = JSON.parse(readFileSync(join(import.meta.dirname, "resources.schema.json"), "utf8")) as object;
const matches = new Ajv2020({ allErrors: true }).compile(schema);

/** Every text in the values: Atmos runs what starts with "!" and fills what is between braces, also inside a text. */
function texts(value: unknown): string[] {
    if (typeof value === "string") return [value];
    if (value === null || typeof value !== "object") return [];
    return Object.entries(value).flatMap(([name, each]) => [name, ...texts(each)]);
}

/** Checks the resources.yaml of a project and writes it as a stack of Atmos. Only values go through, never instructions. */
export function stackOf(text: string, project: Project): object {
    if (!/^\d+$/.test(project.id)) throw new Failure("GitHub gives the number of the repository");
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
    // Nothing is planned from a file that is missing, empty or wrong: to OpenTofu it would look like "delete everything".
    if (problems.length > 0) throw new Failure(`resources.yaml is not right:\n${problems.map((each) => `  - ${each}`).join("\n")}`);
    const { domain, telemetry } = request as { domain: { name: string }; telemetry?: object };
    // Telemetry is always there, on or off: taking it out of the file takes it away, and the pull request shows it.
    const components = { domain, telemetry: { name: domain.name, enabled: telemetry !== undefined } };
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
                    { vars: { ...values, owner: project.repository }, backend: { s3: { key: `${project.id}/${name}.tfstate` } } },
                ]),
            ),
        },
    };
}
