// The image of a job: what its files are, how it is named, and how a job tells what it had to install. The Dockerfile
// beside this file builds it; publish-job-image.yml publishes it; prove-job-image-in.yml runs a job in it.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Failure } from "../lib/task.ts";

/** Where the image is published. One image for every repository: a job names it by its digest. */
export const IMAGE = "ghcr.io/cocreiamo/job";

/** What the image is built from, and nothing else: the Dockerfile, and what it reads. A folder stands for its files. */
export const INPUTS = ["job-image/Dockerfile", "job-image/packages", "job-image/git-core.asc", "job-image/mise.asc", ".github/actions/mise/action.yml", "mise.toml", "mise.lock", ".mise/locks"] as const;

/**
 * What a command leans on of the machine, where no locked tool stands in for it, each as the command starts it: a job in the image
 * proves that both answer (prove.ts). The image had neither on 2026-12-25, and both commands ended there:
 * - a command written in Python starts with `#!/usr/bin/env python3` and asks for its real Python after that
 *   (inherited/README.md, "A repository that offers commands to others"): it reads its answer with these modules;
 * - Copybara starts `git init --ref-format=files --bare` for the repository it copies from. A git before 2.44 does
 *   not know `--ref-format` and ends with 129, which Copybara tells as "Process terminated by signal 1".
 * Each is started in a new, empty folder.
 */
export const OF_THE_MACHINE = [
    { program: "python3", args: ["-c", "import json, subprocess"] },
    { program: "git", args: ["init", "--quiet", "--ref-format=files", "--bare", "repository"] },
] as const;

/** How the Dockerfile reads the names of the packages from the list: the same lines that `packages` below accepts. */
export const READ_THE_LIST = "sed -n 's/^\\([a-z0-9][a-z0-9.+-]*\\): .*/\\1/p'";

/**
 * How the Dockerfile reads the version of mise from .github/actions/mise/action.yml, which every other job installs it
 * through: the line `version: <version>`, and nothing else of the file. Renovate moves the version there alone.
 */
export const READ_THE_VERSION = "sed -n 's/^ *version: \\([0-9][0-9.]*\\)$/\\1/p'";

/** The packages of the list, each with its reason. A line that is not a comment names one package and says why. */
export function packages(list: string): { name: string; why: string }[] {
    const found: { name: string; why: string }[] = [];
    for (const [index, line] of list.split("\n").entries()) {
        if (line.trim() === "" || line.startsWith("#")) continue;
        const [, name, why] = /^([a-z0-9][a-z0-9.+-]*): (\S.*)$/.exec(line) ?? [];
        if (name === undefined || why === undefined) throw new Failure(`job-image/packages, line ${index + 1}: "${line}" names no package with its reason: write \`<package>: <why a job needs it of the image>\``);
        if (found.some((each) => each.name === name)) throw new Failure(`job-image/packages names ${name} twice: keep one line`);
        found.push({ name, why });
    }
    return found;
}

/** The files of the inputs in a repository, sorted. A missing one is a failure: an image of half the inputs is no image. */
export function inputFiles(repository: string): string[] {
    return INPUTS.flatMap((path) => {
        if (!existsSync(join(repository, path))) throw new Failure(`${path} is missing in ${repository}: the image of a job is built from it`);
        return lstatSync(join(repository, path)).isDirectory() ? readdirSync(join(repository, path), { recursive: true, encoding: "utf8" }).map((name) => join(path, name)).filter((file) => lstatSync(join(repository, file)).isFile()) : [path];
    }).sort();
}

/** The tag of the image that these inputs build: their names and their content, hashed. It says which inputs, not which build. */
export function tagOf(repository: string): string {
    const hash = createHash("sha256");
    for (const file of inputFiles(repository)) hash.update(`${file}\0`).update(readFileSync(join(repository, file))).update("\0");
    return `inputs-${hash.digest("hex").slice(0, 16)}`;
}

/** The line of verify.yml that names an image: its digest and, beside it, the tag of the files that built it. publish.ts prints it. */
export const lineFor = (digest: string, inputs: string): string => `image: ${IMAGE}@${digest} # ${inputs}`;

/**
 * The image that the verify.yml of a repository names and the files of that repository: `builtFrom` is the tag
 * written beside the digest, nothing when none is; `inputs` is the tag of the files as they are now. Where the two
 * differ, a file that the image is built from changed and the digest did not. The digest itself is not asked of the
 * registry: the line is written whole by the run that published the image.
 */
export function imageOf(repository: string): { builtFrom: string | undefined; inputs: string } {
    const [, builtFrom] = new RegExp(`^ *${lineFor("sha256:[0-9a-f]{64}", "(inputs-[0-9a-f]{16})")}$`, "m").exec(readFileSync(join(repository, ".github/workflows/verify.yml"), "utf8")) ?? [];
    return { builtFrom, inputs: tagOf(repository) };
}

/** The tools in the data folder of mise, as `<tool>/<version>`, sorted. A name that points to another version is not a tool. */
export function installed(dataFolder: string): string[] {
    const installs = join(dataFolder, "installs");
    // mise keeps a file of its own beside the folders of the tools.
    const tools = existsSync(installs) ? readdirSync(installs).filter((tool) => lstatSync(join(installs, tool)).isDirectory()) : [];
    const found = tools.flatMap((tool) => readdirSync(join(installs, tool)).filter((version) => lstatSync(join(installs, tool, version)).isDirectory()).map((version) => `${tool}/${version}`)).sort();
    if (found.length === 0) throw new Failure(`${installs} holds no tool: this job is not in the image of a job, or MISE_DATA_DIR names another folder than the image's`);
    return found;
}

/** What is there now and was not before. */
export const added = (before: string[], now: string[]): string[] => now.filter((each) => !before.includes(each));
