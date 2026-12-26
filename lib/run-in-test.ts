// The one way a test starts a program. A job of GitHub asks every program for colours (FORCE_COLOR), and says that
// it is a job (GITHUB_ACTIONS, CI): a program then writes other text than on a computer, and a test that reads that
// text fails in the pipeline alone. It happened twice in one day, with zizmor and with mise. So no test starts a
// program itself: run-in-test.test.ts refuses a test file that imports node:child_process or lib/run.ts.
//
// What a program started here is given, whatever the test or the machine says:
//   no colours      NO_COLOR=1, FORCE_COLOR=0, CLICOLOR_FORCE=0, MISE_COLOR=0, TERM=dumb
//   no job          GITHUB_ACTIONS and CI are taken away, unless the test asks for a job (`inAJob`)
//   no terminal     it reads the text of the test or nothing, and what it writes comes back as text
// It does not prove that a program obeys these variables: one that writes colours all the same is told so.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";

export interface InTest {
    // Each may be given as undefined, which is the same as leaving it out: a helper of a test hands on what it was given.
    cwd?: string | undefined;
    /** Everything the program is given, as `env` of node:child_process: the environment of the test when left out. */
    env?: NodeJS.ProcessEnv | undefined;
    /** What the program reads. Without it the program reads nothing. */
    input?: string;
    /** The program is told that it runs in a job of GitHub Actions. Without it, it is told that it does not. */
    inAJob?: boolean | undefined;
}

export interface Ended {
    /** The exit code; 1 when a signal ended the program. */
    status: number;
    stdout: string;
    stderr: string;
    /** `stdout`, then `stderr`: not in the order they were written. */
    output: string;
}

const WITHOUT_COLOURS = { NO_COLOR: "1", FORCE_COLOR: "0", CLICOLOR_FORCE: "0", MISE_COLOR: "0", TERM: "dumb" };
const OF_A_JOB = ["GITHUB_ACTIONS", "CI"] as const;

/** What a program of a test is given: the variables of the test, without colours, and in a job only when asked. */
export function environmentInTest(env: NodeJS.ProcessEnv = process.env, inAJob = false): NodeJS.ProcessEnv {
    const { GITHUB_ACTIONS: _, CI: __, ...rest } = env;
    return { ...rest, ...(inAJob ? Object.fromEntries(OF_A_JOB.map((name) => [name, "true"])) : {}), ...WITHOUT_COLOURS };
}

/** Starts a program without a shell and waits for it. How it ended is for the test to judge. */
export function runInTest(program: string, args: string[] = [], { cwd, env, input, inAJob }: InTest = {}): Ended {
    const result = spawnSync(program, args, {
        cwd,
        env: environmentInTest(env, inAJob),
        input,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    if (result.error) throw new Error(`${program} did not start: ${result.error.message}`);
    return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr, output: result.stdout + result.stderr };
}

/** The same, without stopping the test meanwhile: for a program that asks something of the test itself, such as a server that the test plays. */
export function runInTestBeside(program: string, args: string[] = [], { cwd, env, input, inAJob }: InTest = {}): Promise<Ended> {
    return new Promise((ended, failed) => {
        const child = spawn(program, args, { cwd, env: environmentInTest(env, inAJob), stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
        const written = { stdout: "", stderr: "" };
        for (const name of ["stdout", "stderr"] as const) child[name]!.setEncoding("utf8").on("data", (text: string) => (written[name] += text));
        child.stdin?.end(input);
        child.on("error", (error) => failed(new Error(`${program} did not start: ${error.message}`)));
        child.on("close", (status) => ended({ status: status ?? 1, ...written, output: written.stdout + written.stderr }));
    });
}

/** Starts a program that goes on beside the test, such as a server. It reads nothing, and what it writes is dropped: the test stops it. */
export function startInTest(program: string, args: string[] = [], { cwd, env, inAJob }: Omit<InTest, "input"> = {}): ChildProcess {
    return spawn(program, args, { cwd, env: environmentInTest(env, inAJob), stdio: "ignore" });
}
