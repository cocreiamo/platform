import { spawnSync } from "node:child_process";
import { Failure } from "./task.ts";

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
