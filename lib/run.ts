import { spawn, spawnSync } from "node:child_process";
import { Failure } from "./task.ts";

export interface RunOptions {
    // Each may be given as undefined, which is the same as leaving it out: a caller hands on what it was given.
    cwd?: string | undefined;
    env?: NodeJS.ProcessEnv | undefined;
    input?: string | undefined;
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

/** Shows what the program writes as it comes, and returns it too, errors included. How it ended is for the caller to judge. */
export function runAndRead(program: string, args: string[], { cwd, env }: Pick<RunOptions, "cwd" | "env"> = {}): Promise<{ status: number; output: string }> {
    return new Promise((resolve, reject) => {
        const child = spawn(program, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
        let output = "";
        for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]] as const) {
            from.setEncoding("utf8").on("data", (text: string) => {
                output += text;
                to.write(text);
            });
        }
        child.on("error", (error) => reject(new Failure(`${program} did not start: ${error.message}`)));
        child.on("close", (status) => resolve({ status: status ?? 1, output }));
    });
}
