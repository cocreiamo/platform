import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { closed, machineAlone, notFound } from "./of-the-machine.ts";
import { Failure } from "./task.ts";

export interface RunOptions {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    input?: string;
    /** Return what the program writes instead of showing it. */
    capture?: boolean;
    /** Exit codes that are not a failure. */
    accept?: number[];
    /**
     * The program is of the computer of a person and no job starts it, such as the service manager: it is looked for
     * on the PATH of that person. Say why beside the call.
     */
    ofTheComputer?: boolean;
}

/** What a program is started with. mise puts its tools on the PATH itself, so it gets the machine alone under them. */
const environment = (program: string, env: NodeJS.ProcessEnv | undefined) => (program === "mise" ? machineAlone : closed)({ ...process.env, ...env });

/** Why a program did not start, in one line. A name that the closed PATH does not hold gets the line that says what to write. */
function didNotStart(program: string, error: NodeJS.ErrnoException, cwd: string | undefined): Failure {
    const missing = error.code === "ENOENT" && !program.includes("/") && (cwd === undefined || existsSync(cwd));
    return new Failure(missing ? notFound(program) : `${program} did not start: ${error.message}`);
}

/**
 * Starts a program without a shell, so no value can become a command. The program is looked for among the locked
 * tools and the listed programs of the machine, and finds only those itself: lib/of-the-machine.ts.
 */
export function run(program: string, args: string[], { cwd, env, input, capture = false, accept = [0], ofTheComputer = false }: RunOptions = {}): { status: number; output: string } {
    const result = spawnSync(program, args, {
        cwd,
        env: ofTheComputer ? { ...process.env, ...env } : environment(program, env),
        input,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        stdio: [input === undefined ? "ignore" : "pipe", capture ? "pipe" : "inherit", "inherit"],
    });
    if (result.error) throw didNotStart(program, result.error, cwd);
    const status = result.status ?? 1;
    if (!accept.includes(status)) throw new Failure(`${program} ${args[0] ?? ""} ended with ${result.signal ?? status}`);
    return { status, output: result.stdout ?? "" };
}

/** Shows what the program writes as it comes, and returns it too, errors included. How it ended is for the caller to judge. */
export function runAndRead(program: string, args: string[], { cwd, env }: Pick<RunOptions, "cwd" | "env"> = {}): Promise<{ status: number; output: string }> {
    return new Promise((resolve, reject) => {
        const child = spawn(program, args, { cwd, env: environment(program, env), stdio: ["ignore", "pipe", "pipe"] });
        let output = "";
        for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]] as const) {
            from.setEncoding("utf8").on("data", (text: string) => {
                output += text;
                to.write(text);
            });
        }
        child.on("error", (error) => reject(didNotStart(program, error, cwd)));
        child.on("close", (status) => resolve({ status: status ?? 1, output }));
    });
}
