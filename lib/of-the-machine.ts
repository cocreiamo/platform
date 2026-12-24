// One environment. A command starts a program with a PATH that holds two things and no third: the tools that a
// mise.lock names, and the few programs of the machine that of-the-machine.json lists, each with its reason. So a
// program that one machine happens to have (jq, gh, python3, docker, a browser) is found on none, and a command that
// leans on it fails on the first machine that runs it, a computer or a runner of GitHub, and not months later on a
// smaller one.
//
// Every program is started through here: lib/run.ts for what a command starts, inherited/ci.ts for the steps of
// `ci`, lib/tool.ts for the mise that installs a tool, and .github/actions/mise for the steps of a job
// (close-the-path.ts beside this file).
//
// What it does not close. A PATH hides programs, not files: a program named by its whole path starts, and a locked
// tool still opens a library of the machine that the list does not name, where the machine has one. The image of
// runner-node/ has only the listed packages, so there the list is the whole truth; on a runner of GitHub it is not.
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, sep } from "node:path";

export interface PackageOfTheMachine {
    /** The package of Ubuntu, as `apt-get install` names it. */
    package: string;
    /** The programs of the package that a command finds. A package that is only a library, or data, has none. */
    programs: string[];
    why: string;
}

export interface OfTheMachine {
    packages: PackageOfTheMachine[];
    /** What no package of the image brings, because the job installs it first. */
    broughtByTheJob: { program: string; why: string }[];
}

export const LIST = join(import.meta.dirname, "of-the-machine.json");

export function ofTheMachine(file = LIST): OfTheMachine {
    return JSON.parse(readFileSync(file, "utf8")) as OfTheMachine;
}

/** The names that a command finds beside the locked tools. */
export function programsOfTheMachine(list = ofTheMachine()): string[] {
    return [...list.packages.flatMap((each) => each.programs), ...list.broughtByTheJob.map((each) => each.program)];
}

/** The file that a PATH gives for a name: the first that can be started, with every link followed. */
function found(program: string, path: string): string | undefined {
    for (const folder of path.split(delimiter)) {
        if (folder === "") continue;
        const file = join(folder, program);
        try {
            accessSync(file, constants.X_OK);
            if (statSync(file).isFile()) return realpathSync(file);
        } catch {
            // Not in this folder.
        }
    }
    return undefined;
}

/**
 * An empty file, given to mise in place of the settings of a person (`~/.config/mise/config.toml`): the tools that a
 * person installed for themselves are named by no lock of the repository, so a command gets none of them.
 */
const NO_TOOLS_OF_THE_PERSON = ".no-tools-of-the-person.toml";

/**
 * A folder that holds the listed programs of this machine and nothing else: one link for each, under its own name,
 * to the file that the PATH of `env` gives for it. A listed program that the machine does not have gets no link, and is then
 * not found, as on any machine without it. The folder is named after what it holds, so it is made once.
 */
export function folderOfTheMachine(env: NodeJS.ProcessEnv = process.env, list = ofTheMachine()): string {
    const path = env.PATH ?? "";
    const cache = env.XDG_CACHE_HOME ?? join(env.HOME ?? homedir(), ".cache");
    const links = programsOfTheMachine(list).flatMap((program) => {
        const file = found(program, path);
        return file === undefined ? [] : [[program, file] as const];
    }).sort(([one], [other]) => (one < other ? -1 : 1));
    const parent = join(cache, "cocreiamo-platform", "of-the-machine");
    const folder = join(parent, createHash("sha256").update(JSON.stringify(links)).digest("hex").slice(0, 16));
    if (existsSync(folder)) return folder;
    mkdirSync(parent, { recursive: true });
    // Made beside, then given its name: another command never sees it half made.
    const making = mkdtempSync(join(parent, "making-"));
    for (const [program, file] of links) symlinkSync(file, join(making, program));
    writeFileSync(join(making, NO_TOOLS_OF_THE_PERSON), "");
    try {
        renameSync(making, folder);
    } catch {
        // Another command made the same folder in the meantime.
        rmSync(making, { recursive: true, force: true });
    }
    return folder;
}

/** The environment given, with the programs of the machine alone on the PATH: for mise, which adds its tools itself. */
export function machineAlone(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
    const machine = folderOfTheMachine(env);
    return { ...env, PATH: machine, MISE_GLOBAL_CONFIG_FILE: join(machine, NO_TOOLS_OF_THE_PERSON) };
}

/** Where mise keeps the tools that it installed: a folder of the PATH inside it is the folder of a tool. */
function installsOfMise(env: NodeJS.ProcessEnv): string {
    return join(env.MISE_DATA_DIR ?? join(env.XDG_DATA_HOME ?? join(env.HOME ?? homedir(), ".local/share"), "mise"), "installs");
}

/**
 * The environment that a program is started with: the one given, with the PATH closed. Of the PATH given it keeps
 * the folders of the tools that mise put there, in their order, and replaces every other folder with the one of the
 * machine. A command that mise started has on its PATH the tools of the mise.toml it belongs to.
 *
 * What stays open on a computer: the first command that a person starts from a terminal was given the tools that the
 * person installed for themselves, by a mise that read the settings of that person. Whatever that command starts
 * through mise loses them (`ci`, `check`); a program that it starts itself by name may still find one.
 */
export function closed(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
    const alone = machineAlone(env);
    const installs = installsOfMise(env) + sep;
    const tools = (env.PATH ?? "").split(delimiter).filter((folder) => folder.startsWith(installs));
    return { ...alone, PATH: [...new Set(tools), alone.PATH].join(delimiter) };
}

/** One line for a program that a command asked for and the closed PATH does not hold: what it is, and what to write. */
export function notFound(program: string): string {
    return `\`${program}\` is not a program that a command may start: no lock names it, and it is not one of the programs of the machine. Lock it: add it to \`[tools]\` of mise.toml and run \`mise lock\`. When only the machine can bring it, ask for it in lib/of-the-machine.json of cocreiamo/platform, with the reason`;
}

/** The same for a step that ended with 127, which is how a shell says that it did not find a program. */
export const NOT_FOUND_BY_A_SHELL = `It ended with 127: a shell did not find a program, and its line above names it ("not found"). A command starts only the tools that a lock names and the programs of the machine. Lock the program: add it to \`[tools]\` of mise.toml and run \`mise lock\`. When only the machine can bring it, ask for it in lib/of-the-machine.json of cocreiamo/platform, with the reason`;
