// What a task is given through the environment, and what it hands to the next steps of the job.
import { appendFileSync } from "node:fs";
import { Failure } from "./task.ts";

/** Reads the variables by name and names all the missing ones together. */
export function required<Name extends string>(names: readonly Name[], env: NodeJS.ProcessEnv = process.env, where = "Set"): Record<Name, string> {
    const missing = names.filter((name) => !env[name]);
    if (missing.length > 0) throw new Failure(`${where}: ${missing.join(", ")}`);
    return Object.fromEntries(names.map((name) => [name, env[name]])) as Record<Name, string>;
}

/** Writes to a file of GitHub Actions: GITHUB_OUTPUT for later steps, GITHUB_ENV for their environment. */
export function hand(file: "GITHUB_OUTPUT" | "GITHUB_ENV", values: Record<string, string>): void {
    for (const [name, value] of Object.entries(values)) if (/[\r\n]/.test(value)) throw new Failure(`${name} holds a line break`);
    appendFileSync(required([file])[file], Object.entries(values).map(([name, value]) => `${name}=${value}\n`).join(""));
}
