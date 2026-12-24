// The tools of the commands that every project inherits: actionlint, gitleaks and the others. They are tools of the
// platform, named in its mise.toml and locked in its mise.lock, and of no project. mise fetches the whole platform
// with the commands, at the release that the project follows, so this file always has that mise.toml and that
// mise.lock two folders above it. A command asks for a program here and runs it by its path, in the folder of the
// project: the mise.lock of a project holds only its own tools, and a release of the platform never writes it.
import { spawnSync } from "node:child_process";
import { delimiter, join } from "node:path";
import { machineAlone } from "./of-the-machine.ts";
import { Failure } from "./task.ts";

/** The platform that this file is part of: the repository itself, or the copy that mise fetched for a project. */
const platform = join(import.meta.dirname, "..");

/** Runs mise in a folder that mise fetched, whose mise.toml no person was asked to trust. */
function mise(folder: string, args: string[], env: NodeJS.ProcessEnv = {}): { status: number; output: string; errors: string } {
    const trusted = [process.env.MISE_TRUSTED_CONFIG_PATHS, folder].filter(Boolean).join(delimiter);
    // mise finds its own tools, and what it starts to install one finds the programs of the machine and no other.
    const result = spawnSync("mise", ["--cd", folder, ...args], { encoding: "utf8", env: machineAlone({ ...process.env, MISE_TRUSTED_CONFIG_PATHS: trusted, ...env }) });
    if (result.error) throw new Failure(`mise did not start: ${result.error.message}`);
    return { status: result.status ?? 1, output: result.stdout.trim(), errors: result.stderr.trim() };
}

/**
 * The path of a program of the platform, at the version that its mise.lock records; installed first when it is not
 * there yet. `from` is the tool that brings the program, as mise.toml of the platform names it, when the two differ.
 *
 * `folder` is for a command of another repository that offers commands as the platform does (the command `tool`):
 * the folder where mise fetched that repository. The program then comes from the mise.toml and the mise.lock there.
 */
export function tool(program: string, from = program, folder = platform): string {
    const whose = `a tool of ${folder === platform ? "the platform" : "the repository"} in ${folder}`;
    const found = mise(folder, ["which", program]);
    if (found.status === 0) return found.output;
    // A tool that npm brings is installed by the Node that the same mise.toml names, which a project with another Node
    // does not have; one that comes from PyPI by uv, on the Python of that mise.toml.
    const needed = from.startsWith("npm:") ? ["node", from] : from.startsWith("pipx:") ? ["python", "uv", from] : [from];
    // Only what mise.lock records, with its checksum: never a version that mise would choose now.
    const installed = mise(folder, ["install", ...needed], { MISE_LOCKED: "1" });
    if (installed.status !== 0) throw new Failure(`mise could not install ${from}, ${whose}:\n${installed.errors}`);
    const now = mise(folder, ["which", program]);
    if (now.status !== 0) throw new Failure(`${program} is not a program of ${from}, ${whose}:\n${now.errors}`);
    return now.output;
}
