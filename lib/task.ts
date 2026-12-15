// What every task shares: how it starts a program, how it fails, how it speaks to GitHub Actions.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

/** A failure to explain to the reader, not a bug: it is shown without a stack. */
export class Failure extends Error {}

/** Runs the task. A failure becomes one line, which GitHub shows on the run. */
export async function task(body: () => void | Promise<void>): Promise<void> {
    try {
        await body();
    } catch (error) {
        console.error(`${process.env.GITHUB_ACTIONS ? "::error::" : ""}${error instanceof Failure ? error.message : (error as Error).stack}`);
        process.exitCode = 1;
    }
}

export interface RunOptions {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    input?: string;
    /** Return what the program writes instead of showing it. */
    capture?: boolean;
    /** Exit codes that are not a failure. */
    accept?: number[];
}

/** Starts a program without a shell, so no value can become a command. */
export function run(program: string, args: string[], { cwd, env, input, capture = false, accept = [0] }: RunOptions = {}): { status: number; output: string } {
    const result = spawnSync(program, args, {
        cwd,
        env: { ...process.env, ...env },
        input,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        stdio: [input === undefined ? "ignore" : "pipe", capture ? "pipe" : "inherit", "inherit"],
    });
    if (result.error) throw new Failure(`${program} did not start: ${result.error.message}`);
    const status = result.status ?? 1;
    if (!accept.includes(status)) throw new Failure(`${program} ${args[0] ?? ""} ended with ${result.signal ?? status}`);
    return { status, output: result.stdout ?? "" };
}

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
