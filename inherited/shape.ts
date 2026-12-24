// The shape of a repository: what cocreiamo/template gives it at birth and it must keep. It is defined here and
// nowhere else, so a release of the platform can change it and every repository learns it with that release.
// check:shape reads it. What a repository writes itself is not compared: the words of its README, its resources.yaml,
// its tools and commands, what it gives to lifecycle.yml, its other jobs and workflows, who owns its folders, the
// licences of the code it holds. mise.lock is part of the shape too, and check:tools keeps it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const template = "https://github.com/cocreiamo/template";
const entryWorkflow = ".github/workflows/lifecycle.yml";

/** The files that every repository has. What each must hold, if anything, is in the rules below. */
const inEveryRepository = ["README.md", "LICENSE", ".gitignore", "REUSE.toml", "mise.toml", ".github/CODEOWNERS", entryWorkflow];

/** The files that a public repository has as well: how to report a vulnerability, and its measure by OpenSSF Scorecard. */
const inPublicRepository = ["SECURITY.md", ".github/workflows/scorecard.yml"];

/** The files that are the same in every repository, comments apart, each with its original in the platform. */
const sameAsInPlatform = { ".github/workflows/scorecard.yml": ".github/workflows/scorecard.yml" };

/** The paths whose changes govern the repository: CODEOWNERS gives each an owner. */
const governed = ["/.github/CODEOWNERS", "/.github/workflows/"];

/** What the entry workflow starts on, at least: without them nothing verifies a change or publishes it. */
const entryEvents = ["pull_request", "push"];

/** One place that names the release of the platform that the repository follows. */
interface Pin {
    where: string;
    commit: string;
    version: string;
}

/** The lines of a file that say something: no comment, no empty line. */
function said(text: string): string[] {
    return text.split("\n").map((line) => line.trimEnd()).filter((line) => line.trim() !== "" && !line.trimStart().startsWith("#"));
}

const isCommit = (ref: string) => /^[0-9a-f]{40}$/.test(ref);

/** The include of `inherited/<what>` in mise.toml, as a pin; a loss when it is not there or is not a commit with its version. */
function included(miseToml: string, what: "mise.toml" | "tasks", list: string, losses: string[]): Pin | undefined {
    const line = `"git::https://github.com/cocreiamo/platform.git//inherited/${what}?ref=`;
    const found = said(miseToml).find((each) => each.includes(line));
    if (found === undefined) {
        losses.push(`mise.toml does not include inherited/${what} of the platform: add this line to ${list}: ${line}<commit>", # <version>`);
        return undefined;
    }
    const [, ref = "", version = ""] = /\?ref=([^"]*)"\s*,?\s*(?:#\s*(\S+))?/.exec(found) ?? [];
    return pin(`mise.toml, inherited/${what}`, ref, version, `mise.toml follows inherited/${what} at`, '?ref=<commit>", # v1.2.3', losses);
}

function pin(where: string, ref: string, version: string, follows: string, example: string, losses: string[]): Pin | undefined {
    const how = `write the commit of a release, 40 characters, and its version after it, as in \`${example}\``;
    if (!isCommit(ref)) losses.push(`${follows} "${ref}": ${how}`);
    else if (version === "") losses.push(`${follows} "${ref}" with no version: ${how}`);
    else return { where, commit: ref, version };
    return undefined;
}

/** Every call of lifecycle.yml of the platform in a workflow, as the text after the `@`. */
function calls(workflow: string): string[] {
    return said(workflow).flatMap((line) => {
        const found = /^\s*(?:-\s*)?uses:\s*cocreiamo\/platform\/\.github\/workflows\/lifecycle\.yml@(.*)$/.exec(line);
        return found ? [found[1]!] : [];
    });
}

/** The entry workflow: one call of lifecycle.yml of the platform, by commit, on a pull request and on a push. */
function entry(workflow: string, losses: string[]): Pin | undefined {
    const lines = said(workflow);
    const start = lines.findIndex((line) => /^["']?on["']?:/.test(line));
    const end = lines.findIndex((line, index) => index > start && /^\S/.test(line));
    const on = start === -1 ? "" : lines.slice(start, end === -1 ? undefined : end).join("\n");
    for (const event of entryEvents) {
        if (!new RegExp(`(?<![\\w-])${event}(?![\\w-])`).test(on)) losses.push(`${entryWorkflow} does not start on \`${event}\`: add it under \`on:\`, as in ${template}`);
    }
    const found = calls(workflow);
    if (found.length === 0) {
        losses.push(`${entryWorkflow} does not call the platform: give its job \`uses: cocreiamo/platform/.github/workflows/lifecycle.yml@<commit> # <version>\`, as in ${template}`);
        return undefined;
    }
    if (found.length > 1) {
        losses.push(`${entryWorkflow} calls lifecycle.yml of the platform ${found.length} times: keep one job that calls it`);
        return undefined;
    }
    const [, ref = "", version = ""] = /^(\S*)\s*(?:#\s*(\S+))?/.exec(found[0]!) ?? [];
    return pin(entryWorkflow, ref, version, `${entryWorkflow} calls the platform at`, "@<commit> # v1.2.3", losses);
}

/** The licences that REUSE.toml names, each once. */
function licences(reuseToml: string): string[] {
    const named = said(reuseToml)
        .filter((line) => /^\s*SPDX-License-Identifier\s*=/.test(line))
        .flatMap((line) => [...line.slice(line.indexOf("=")).matchAll(/"([^"]*)"/g)].map((found) => found[1]!))
        .flatMap((expression) => expression.split(/[\s()]+/))
        .filter((word) => word !== "" && !["AND", "OR", "WITH"].includes(word));
    return [...new Set(named)];
}

/**
 * Says what the repository in `repository` has lost of its shape, one line for each loss; nothing when it has it all.
 * `platform` is the folder of the platform at the release that the repository follows, where the originals are.
 * `isPublic` is undefined where nobody can say, such as on a computer: then what only a public repository needs is not asked.
 */
export function lostShape(repository: string, platform: string, isPublic: boolean | undefined): string[] {
    const losses: string[] = [];
    const read = (path: string) => (existsSync(join(repository, path)) ? readFileSync(join(repository, path), "utf8") : undefined);

    for (const path of inEveryRepository) {
        if (read(path) === undefined) losses.push(`${path} is missing: copy it from ${template}, and write in it what is of this repository`);
    }
    for (const path of inPublicRepository) {
        if (isPublic === true && read(path) === undefined) losses.push(`${path} is missing, and this repository is public: copy it from ${template}`);
    }
    for (const [path, original] of Object.entries(sameAsInPlatform)) {
        const copy = read(path);
        if (copy !== undefined && said(copy).join("\n") !== said(readFileSync(join(platform, original), "utf8")).join("\n")) {
            losses.push(`${path} is not the one of the platform: copy ${original} of cocreiamo/platform over it, at the release that this repository follows`);
        }
    }

    const pins: (Pin | undefined)[] = [];
    const miseToml = read("mise.toml");
    if (miseToml !== undefined) {
        pins.push(included(miseToml, "mise.toml", "`include`", losses), included(miseToml, "tasks", "`includes` of [task_config]", losses));
    }
    const workflow = read(entryWorkflow);
    if (workflow !== undefined) pins.push(entry(workflow, losses));
    const [first, ...others] = pins;
    // Not the newest release: a repository may follow an older one for days. The same one, in the three places.
    if (pins.length === 3 && first !== undefined && others.every((each) => each !== undefined) && others.some((each) => each!.commit !== first.commit || each!.version !== first.version)) {
        losses.push(["The three pins of the platform disagree: write the same commit and version in all of them.", ...pins.map((each) => `  ${each!.where}: ${each!.commit} # ${each!.version}`)].join("\n"));
    }

    const workflows = join(repository, ".github/workflows");
    for (const name of existsSync(workflows) ? readdirSync(workflows).sort() : []) {
        const path = `.github/workflows/${name}`;
        if (path !== entryWorkflow && /\.ya?ml$/.test(name) && calls(read(path) ?? "").length > 0) {
            losses.push(`${path} calls lifecycle.yml of the platform too: ${entryWorkflow} is the one entry workflow, move what it starts there`);
        }
    }

    const owners = read(".github/CODEOWNERS");
    const owned = said(owners ?? "");
    for (const path of owners === undefined ? [] : governed) {
        if (!owned.some((line) => line.split(/\s+/)[0] === path && /\s\S/.test(line))) losses.push(`.github/CODEOWNERS gives ${path} no owner: add the line \`${path} @<owner>\``);
    }

    const reuseToml = read("REUSE.toml");
    if (reuseToml !== undefined) {
        if (!said(reuseToml).some((line) => line.trim() === "[[annotations]]")) losses.push(`REUSE.toml gives no file a licence: add an \`[[annotations]]\` for \`path = "**"\`, as in ${template}`);
        for (const licence of licences(reuseToml)) {
            if (read(`LICENSES/${licence}.txt`) === undefined) losses.push(`REUSE.toml names the licence ${licence}, and LICENSES/${licence}.txt is missing: add the text of the licence there`);
        }
    }
    return losses;
}
