// The shape of a repository: what cocreiamo/template gives it at birth and it must keep. It is defined here and
// nowhere else, so a release of the platform can change it and every repository learns it with that release.
// check:shape reads it. What a repository writes itself is not compared: the words of its README, its resources.yaml,
// its tools and its own commands, what it gives to lifecycle.yml, its other jobs, the licences of the code it holds.
// mise.lock is part of the shape too, and check:tools keeps it: it holds the tools of the repository only.
// Four things must stay equal everywhere, and are checked here instead of being remembered: a repository has no
// workflow of its own that it did not declare, defines no command that it inherits, installs nothing without a
// lock (hermetic.ts), and fixes no number of workers (elastic.ts).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { lockPlatformsSetting } from "../lib/lock-platforms.ts";
import { notElastic } from "./elastic.ts";
import { notHermetic, ours, taskFolders } from "./hermetic.ts";

const template = "https://github.com/cocreiamo/template";
const entryWorkflow = ".github/workflows/lifecycle.yml";

/** The files that every repository has. What each must hold, if anything, is in the rules below. */
const inEveryRepository = ["README.md", "LICENSE", ".gitignore", "REUSE.toml", "mise.toml", entryWorkflow];

/**
 * The files that are the same in every repository, to the letter, each with its original in the platform: how to
 * report a vulnerability, and the measure by OpenSSF Scorecard. Public or private, a repository has both: the job of
 * Scorecard skips itself where the repository is private, so no rule here asks who can read the repository.
 */
const sameAsInPlatform = { "SECURITY.md": "SECURITY.md", ".github/workflows/scorecard.yml": ".github/workflows/scorecard.yml" };

/**
 * Where a repository declares the workflows that are its own, one on a line with the reason: `catalogs.yml: why`.
 * A repository needs none: what it verifies, builds and publishes is a command that lifecycle.yml runs.
 */
export const ownWorkflows = ".github/own-workflows";

/**
 * The inherited commands that a repository may define again, each with the reason. Every other one is inherited as
 * it is: a copy in a repository is a copy to keep in thirty places.
 */
const replaceable: Record<string, string> = { update: "its dependencies are not where the inherited one looks" };

/**
 * The name of the job that calls lifecycle.yml. GitHub names a check of a called workflow after its caller, so the
 * check that the rules of every repository and its merge queue wait for is `lifecycle / verify / Verify`. A job with
 * another name reports another check: the required one is never reported, and the queue waits for ever, in silence.
 */
const entryJob = "lifecycle";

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

/**
 * The include of the commands of the platform in mise.toml, as a pin; a loss when it is not there or is not a commit
 * with its version. It is the only include of the platform: the commands bring their tools with them (lib/tool.ts).
 */
function included(miseToml: string, losses: string[]): Pin | undefined {
    const line = '"git::https://github.com/cocreiamo/platform.git//inherited/tasks?ref=';
    const found = said(miseToml).find((each) => each.includes(line));
    if (found === undefined) {
        losses.push(`mise.toml does not include inherited/tasks of the platform: add this line to \`includes\` of [task_config]: ${line}<commit>", # <version>`);
        return undefined;
    }
    const [, ref = "", version = ""] = /\?ref=([^"]*)"\s*,?\s*(?:#\s*(\S+))?/.exec(found) ?? [];
    return pin("mise.toml, inherited/tasks", ref, version, "mise.toml follows inherited/tasks at", '?ref=<commit>", # v1.2.3', losses);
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

const indent = (line: string) => line.length - line.trimStart().length;

/**
 * The name that GitHub gives the one job that calls lifecycle.yml of the platform, as the first part of the name of
 * every check of that call: its `name:` when it has one, or else its key under `jobs:`.
 */
function callingJob(lines: string[]): string {
    const call = lines.findIndex((line) => calls(line).length > 0);
    const inJob = indent(lines[call]!);
    const start = lines.findLastIndex((line, index) => index < call && indent(line) < inJob);
    const end = lines.findIndex((line, index) => index > call && indent(line) < inJob);
    const own = lines.slice(start + 1, end === -1 ? undefined : end).find((line) => indent(line) === inJob && /^\s*name\s*:/.test(line));
    // What YAML reads of a plain or quoted word, without a comment after it.
    const word = (text: string) => text.replace(/\s+#.*$/, "").trim().replace(/^(["'])(.*)\1$/, "$2");
    if (own !== undefined) return word(own.slice(own.indexOf(":") + 1));
    return word((lines[start] ?? "").replace(/\s+#.*$/, "").replace(/:\s*$/, ""));
}

/**
 * The entry workflow: one call of lifecycle.yml of the platform, by commit, on a pull request and on a push, from the
 * job that the required check is named after.
 */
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
    const named = callingJob(lines);
    if (named !== entryJob) {
        losses.push(`${entryWorkflow} names the job that calls the platform \`${named}\`: write \`  ${entryJob}:\` on the line above its \`uses:\`, and no \`name:\` in the job. The rules of the repository wait for the check \`${entryJob} / verify / Verify\`: a job with another name never reports it, and no pull request is merged`);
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
 * The files of .github/workflows that are not of every repository and that the repository did not declare, and what
 * is wrong in its declaration. A workflow of its own is a way that only this repository has: it says why.
 */
export function strayWorkflows(repository: string): string[] {
    const losses: string[] = [];
    const folder = join(repository, ".github/workflows");
    const present = existsSync(folder) ? readdirSync(folder).sort() : [];
    const ofEvery = [entryWorkflow, ...Object.keys(sameAsInPlatform)].filter((path) => path.startsWith(".github/workflows/")).map((path) => path.slice(".github/workflows/".length));
    const declared = new Map<string, string>();
    const declaration = existsSync(join(repository, ownWorkflows)) ? readFileSync(join(repository, ownWorkflows), "utf8") : "";
    for (const line of said(declaration)) {
        const [, name, reason = ""] = /^([^\s:]+):\s*(.*)$/.exec(line.trim()) ?? [];
        if (name === undefined) losses.push(`${ownWorkflows} has the line "${line.trim()}", which names no workflow: write \`<file>: <why this repository needs it>\``);
        else if (ofEvery.includes(name)) losses.push(`${ownWorkflows} names ${name}, which every repository has: take the line away`);
        else if (!present.includes(name)) losses.push(`${ownWorkflows} names ${name}, which is not in .github/workflows: take the line away`);
        else if (reason === "") losses.push(`${ownWorkflows} names ${name} with no reason: write after the colon why this repository needs it`);
        else declared.set(name, reason);
    }
    for (const name of present) {
        if (ofEvery.includes(name) || declared.has(name)) continue;
        losses.push(`.github/workflows/${name} is a workflow that only this repository has: move what it does to a command that lifecycle.yml runs (\`check:<name>\`, \`build\`, \`test\`) and take the file away, or declare it in ${ownWorkflows} with the line \`${name}: <why this repository needs it>\``);
    }
    return losses;
}

const inheritedTasks = "inherited/tasks";

/** Every file under a folder, as its path from the folder. The copy of the platform that mise fetched is no git repository. */
function filesUnder(folder: string): string[] {
    return readdirSync(folder, { recursive: true, withFileTypes: true }).filter((each) => each.isFile()).map((each) => relative(folder, join(each.parentPath, each.name)).replaceAll("\\", "/"));
}

/** The names of the commands in a folder of commands, as mise names them: check/licences.ts is check:licences. */
function commandsIn(files: string[], folder: string): Map<string, string> {
    const commands = new Map<string, string>();
    for (const path of files) {
        if (!path.startsWith(`${folder}/`)) continue;
        const name = path.slice(folder.length + 1).replace(/\.[^./]*$/, "").replace(/\/_default$/, "").replaceAll("/", ":");
        commands.set(name, path);
    }
    return commands;
}

/** The commands that mise.toml defines, each with where: `[tasks.build]`, `[tasks."check:types"]`, a key of `[tasks]`. */
function commandsOf(miseToml: string): Map<string, string> {
    const commands = new Map<string, string>();
    let inTasks = false;
    for (const line of said(miseToml)) {
        const table = /^\s*\[+\s*([^\]]*?)\s*\]+/.exec(line)?.[1];
        if (table !== undefined) {
            inTasks = table === "tasks";
            const name = /^tasks\.(?:"([^"]+)"|'([^']+)'|([\w-]+))$/.exec(table);
            if (name) commands.set(name[1] ?? name[2] ?? name[3]!, `mise.toml, [${table}]`);
        } else if (inTasks) {
            const name = /^\s*(?:"([^"]+)"|'([^']+)'|([\w-]+))\s*=/.exec(line);
            if (name) commands.set(name[1] ?? name[2] ?? name[3]!, "mise.toml, [tasks]");
        }
    }
    return commands;
}

/** The commands that the repository defines and the platform already gives: a copy that falls behind the original. */
function copiedCommands(repository: string, platform: string, miseToml: string): string[] {
    const inherited = commandsIn(filesUnder(join(platform, inheritedTasks)).map((path) => `${inheritedTasks}/${path}`), inheritedTasks);
    const files = ours(repository);
    const own = new Map([...taskFolders(miseToml).flatMap((folder) => [...commandsIn(files, folder)]), ...commandsOf(miseToml)]);
    return [...own].filter(([name]) => inherited.has(name)).sort().map(([name, where]) =>
        name in replaceable
            ? undefined
            : `${where} defines \`${name}\`, which the platform already gives: take it away: it is inherited. What this repository checks beside it is a command of its own, \`check:<name>\``,
    ).filter((loss) => loss !== undefined);
}

/**
 * What must stay equal in every repository and in the platform itself: the platforms that the tools are locked for,
 * no workflow that is not declared, no install without a lock, and no fixed number of workers.
 */
export function lostEverywhere(repository: string): string[] {
    return [...otherPlatforms(repository), ...strayWorkflows(repository), ...notHermetic(repository), ...notElastic(repository)];
}

/**
 * A plain `mise lock` locks for the platforms that the mise.toml beside it names, so that line is in every
 * repository. It says what lib/lock-platforms.ts declares, or the lock of one repository is not that of the others.
 */
function otherPlatforms(repository: string): string[] {
    const path = join(repository, "mise.toml");
    if (!existsSync(path)) return [];
    const found = said(readFileSync(path, "utf8")).find((line) => /^\s*lockfile_platforms\s*=/.test(line))?.trim();
    if (found?.replace(/\s+/g, " ") === lockPlatformsSetting) return [];
    return [`mise.toml locks its tools for ${found === undefined ? "no platform that it names" : `\`${found}\``}, and the platform declares others: write \`${lockPlatformsSetting}\` in \`[settings]\` and run \`mise lock\`, which takes any other platform out of mise.lock`];
}

/**
 * Says what the repository in `repository` has lost of its shape, one line for each loss; nothing when it has it all.
 * `platform` is the folder of the platform at the release that the repository follows, where the originals are.
 */
export function lostShape(repository: string, platform: string): string[] {
    const losses: string[] = [];
    const read = (path: string) => (existsSync(join(repository, path)) ? readFileSync(join(repository, path), "utf8") : undefined);

    for (const path of inEveryRepository) {
        if (read(path) === undefined) losses.push(`${path} is missing: copy it from ${template} and adapt it`);
    }
    for (const [path, original] of Object.entries(sameAsInPlatform)) {
        const copy = read(path);
        if (copy === undefined) losses.push(`${path} is missing: copy it from ${template}`);
        else if (copy !== readFileSync(join(platform, original), "utf8")) {
            losses.push(`${path} is not the one of the platform: copy ${original} of cocreiamo/platform over it, at the release that this repository follows`);
        }
    }

    const miseToml = read("mise.toml");
    // Until version 5 a repository included the tools of the commands too, and locked them in its own mise.lock.
    if (miseToml !== undefined && said(miseToml).some((line) => line.includes("cocreiamo/platform.git//inherited/mise.toml"))) {
        losses.push("mise.toml still includes inherited/mise.toml of the platform, which is no longer there: remove that line, give `[tools]` a `node` if it has none, and run `mise lock`");
    }
    const commands = miseToml === undefined ? undefined : included(miseToml, losses);
    const workflow = read(entryWorkflow);
    const called = workflow === undefined ? undefined : entry(workflow, losses);
    // Not the newest release: a repository may follow an older one for days. The same one, in the two places.
    if (commands !== undefined && called !== undefined && (commands.commit !== called.commit || commands.version !== called.version)) {
        losses.push(["The two pins of the platform disagree: write the same commit and version in both.", ...[commands, called].map((each) => `  ${each.where}: ${each.commit} # ${each.version}`)].join("\n"));
    }

    const workflows = join(repository, ".github/workflows");
    for (const name of existsSync(workflows) ? readdirSync(workflows).sort() : []) {
        const path = `.github/workflows/${name}`;
        if (path !== entryWorkflow && /\.ya?ml$/.test(name) && calls(read(path) ?? "").length > 0) {
            losses.push(`${path} calls lifecycle.yml of the platform too: ${entryWorkflow} is the one entry workflow, move what it starts there`);
        }
    }

    const reuseToml = read("REUSE.toml");
    if (reuseToml !== undefined) {
        if (!said(reuseToml).some((line) => line.trim() === "[[annotations]]")) losses.push(`REUSE.toml gives no file a licence: add an \`[[annotations]]\` for \`path = "**"\`, as in ${template}`);
        for (const licence of licences(reuseToml)) {
            if (read(`LICENSES/${licence}.txt`) === undefined) losses.push(`REUSE.toml names the licence ${licence}, and LICENSES/${licence}.txt is missing: add the text of the licence there`);
        }
    }
    if (miseToml !== undefined) losses.push(...copiedCommands(repository, platform, miseToml));
    losses.push(...lostEverywhere(repository));
    return losses;
}
