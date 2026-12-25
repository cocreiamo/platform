// The shape of a repository: what cocreiamo/template gives it at birth and it must keep. It is defined here and
// nowhere else, so a release of the platform can change it and every repository learns it with that release.
// check:shape reads it. What a repository writes itself is not compared: the words of its README, its resources.yaml,
// its tools and its own commands, what it gives to lifecycle.yml, its other jobs, the licences of the code it holds.
// mise.lock is part of the shape too, and check:tools keeps it: it holds the tools of the repository only.
// Five things must stay equal everywhere, and are checked here instead of being remembered: a repository has no
// workflow of its own that it did not declare, defines no command that it inherits, installs nothing without a
// lock (hermetic.ts), fixes no number of workers (elastic.ts), and keeps `.claude/` out of git.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { devNull } from "node:os";
import { join, relative } from "node:path";
import { lockPlatformsSetting } from "../lib/lock-platforms.ts";
import { run } from "../lib/run.ts";
import { notElastic } from "./elastic.ts";
import { isAction, isWorkflow, notHermetic, ours, taskFolders, taskTables } from "./hermetic.ts";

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

/**
 * One of the two places that name the release of the platform that the repository follows: the include of the
 * commands in mise.toml, and the call of the entry workflow.
 *
 * Each names the release by its tag, `v1.2.3`, and not by its commit. GitHub signs, in the claims of a job, the words
 * that the caller wrote after the `@`: a call by tag gives `job_workflow_ref` as `...@refs/tags/v1.2.3`, a call by
 * commit gives the commit alone (claims/recorded.ts, asked again every week). The credential brokers admit a job by
 * that claim, so with a tag they can ask for "a release" instead of keeping a list of commits. A tag of the platform
 * can be trusted to stay where it is: only an administrator creates `v*`, nobody moves or deletes one, a release
 * cannot be changed, and those walls are checked every week. This holds for the platform alone: the actions of others
 * stay named by a commit, and check:workflows refuses them otherwise.
 */
interface Place {
    /** The file, as the message names it. */
    file: string;
    /** What the place says of what it names, before the ref in quotes. */
    follows: string;
    /** What is written after `ref=` or `@`. */
    ref: string;
    /** The first word of the comment after it, where a repository wrote the version until v9. */
    noted: string;
    /** The line to write for a release. */
    line: (version: string) => string;
}

/** The lines of a file that say something: no comment, no empty line. */
function said(text: string): string[] {
    return text.split("\n").map((line) => line.trimEnd()).filter((line) => line.trim() !== "" && !line.trimStart().startsWith("#"));
}

const isCommit = (ref: string) => /^[0-9a-f]{40}$/.test(ref);

/** The tag of a release: exactly three numbers. `v1` is a tag that moves, `v1.2.3-rc.1` is no release. */
const isRelease = (ref: string) => /^v\d+\.\d+\.\d+$/.test(ref);

/** The later of two releases, by their numbers. */
function newer(one: string, other: string): string {
    const numbers = (release: string) => release.slice(1).split(".").map(Number);
    const [a, b] = [numbers(one), numbers(other)];
    const differs = a.findIndex((number, index) => number !== b[index]);
    return differs !== -1 && a[differs]! < b[differs]! ? other : one;
}

const includeLine = '"git::https://github.com/cocreiamo/platform.git//inherited/tasks?ref=';
const callLine = "uses: cocreiamo/platform/.github/workflows/lifecycle.yml@";
const anyRelease = "where `<version>` is the tag of a release, as `v1.2.3`";

/**
 * The include of the commands of the platform in mise.toml; a loss when it is not there. It is the only include of
 * the platform: the commands bring their tools with them (lib/tool.ts).
 */
function included(miseToml: string, losses: string[]): Place | undefined {
    const found = said(miseToml).find((each) => each.includes(includeLine));
    if (found === undefined) {
        losses.push(`mise.toml does not include inherited/tasks of the platform: add this line to \`includes\` of [task_config]: ${includeLine}<version>", ${anyRelease}`);
        return undefined;
    }
    const [, ref = "", noted = ""] = /\?ref=([^"]*)"\s*,?\s*(?:#\s*(\S+))?/.exec(found) ?? [];
    return { file: "mise.toml", follows: "mise.toml follows inherited/tasks at", ref, noted, line: (version) => `${includeLine}${version}",` };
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
 * The entry workflow: one call of lifecycle.yml of the platform, on a pull request and on a push, from the job that
 * the required check is named after.
 */
function entry(workflow: string, losses: string[]): Place | undefined {
    const lines = said(workflow);
    const start = lines.findIndex((line) => /^["']?on["']?:/.test(line));
    const end = lines.findIndex((line, index) => index > start && /^\S/.test(line));
    const on = start === -1 ? "" : lines.slice(start, end === -1 ? undefined : end).join("\n");
    for (const event of entryEvents) {
        if (!new RegExp(`(?<![\\w-])${event}(?![\\w-])`).test(on)) losses.push(`${entryWorkflow} does not start on \`${event}\`: add it under \`on:\`, as in ${template}`);
    }
    const found = calls(workflow);
    if (found.length === 0) {
        losses.push(`${entryWorkflow} does not call the platform: give its job \`${callLine}<version>\`, ${anyRelease}, as in ${template}`);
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
    const [, ref = "", noted = ""] = /^(\S*)\s*(?:#\s*(\S+))?/.exec(found[0]!) ?? [];
    return { file: entryWorkflow, follows: `${entryWorkflow} calls the platform at`, ref, noted, line: (version) => `${callLine}${version}` };
}

/**
 * What the two places lose: one that names no release, with the line to write, and two that name different releases.
 * The version for the line is the one of the other place when that is a release, or else the one that this place
 * had in its comment, as every repository wrote it until v9.
 */
function sameRelease(places: Place[]): string[] {
    const losses: string[] = [];
    const releases = places.filter((place) => isRelease(place.ref));
    for (const place of places.filter((each) => !isRelease(each.ref))) {
        const version = releases[0]?.ref ?? (isRelease(place.noted) ? place.noted : undefined);
        losses.push(`${place.follows} "${place.ref}": name the release by its tag, three numbers, and not by a commit or a branch: write \`${place.line(version ?? "<version>")}\`${version === undefined ? ", where `<version>` is that tag, as `v1.2.3`" : ""}`);
    }
    // Not the newest release: a repository may follow an older one for days. The same one, in the two places.
    if (releases.length === 2 && releases[0]!.ref !== releases[1]!.ref) {
        const version = newer(releases[0]!.ref, releases[1]!.ref);
        losses.push(["The two places that name the platform disagree: write the same release in both, the newer of the two.", ...releases.map((each) => `  ${each.file} names ${each.ref}: write \`${each.line(version)}\``)].join("\n"));
    }
    return losses;
}

/**
 * Every other workflow or action of the platform that the repository names, in a workflow or an action of its own,
 * at something that is neither a release nor a commit: a branch, a tag that moves. check:workflows lets zizmor accept
 * a tag for the platform, and zizmor cannot tell a tag from a branch, or a release from another tag. A commit passes:
 * nobody can move it.
 */
function movingRefs(repository: string): string[] {
    const losses: string[] = [];
    for (const path of ours(repository).filter((each) => isWorkflow(each) || isAction(each))) {
        readFileSync(join(repository, path), "utf8").split("\n").forEach((line, index) => {
            const [, what, ref] = /^\s*(?:-\s*)?uses:\s*["']?(cocreiamo\/platform(?:\/[^@\s"']*)?)@([^\s"'#]*)/.exec(line) ?? [];
            if (what === undefined || ref === undefined || isRelease(ref) || isCommit(ref)) return;
            // The entry call has its own line above, with the release to write.
            if (path === entryWorkflow && `uses: ${what}@` === callLine) return;
            losses.push(`${path}:${index + 1}: \`${what}\` of the platform is named at "${ref}", which is not a release: write \`uses: ${what}@<version>\`, ${anyRelease}`);
        });
    }
    return losses;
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

const tableName = /^(?:"([^"]+)"|'([^']+)'|([\w-]+))$/;

/**
 * The commands that a file defines in tables, each with where. In mise.toml: `[tasks.build]`, `[tasks."check:types"]`,
 * a key of `[tasks]`. In a file of commands that `includes` names, every table is a command: `[build]`, `["check:types"]`.
 */
function commandsOf(text: string, file: string): Map<string, string> {
    const commands = new Map<string, string>();
    const onlyCommands = file !== "mise.toml";
    let inTasks = false;
    for (const line of said(text)) {
        const table = /^\s*\[+\s*([^\]]*?)\s*\]+/.exec(line)?.[1];
        if (table !== undefined) {
            inTasks = table === "tasks" && !onlyCommands;
            const name = onlyCommands ? tableName.exec(table) : /^tasks\.(.+)$/.exec(table)?.[1]?.match(tableName);
            if (name) commands.set(name[1] ?? name[2] ?? name[3]!, `${file}, [${table}]`);
        } else if (inTasks) {
            const name = /^\s*(?:"([^"]+)"|'([^']+)'|([\w-]+))\s*=/.exec(line);
            if (name) commands.set(name[1] ?? name[2] ?? name[3]!, `${file}, [tasks]`);
        }
    }
    return commands;
}

/** The commands that the repository defines and the platform already gives: a copy that falls behind the original. */
function copiedCommands(repository: string, platform: string, miseToml: string): string[] {
    const inherited = commandsIn(filesUnder(join(platform, inheritedTasks)).map((path) => `${inheritedTasks}/${path}`), inheritedTasks);
    const files = ours(repository);
    const tables = taskTables(miseToml).filter((file) => file === "mise.toml" || files.includes(file)).flatMap((file) => [...commandsOf(file === "mise.toml" ? miseToml : readFileSync(join(repository, file), "utf8"), file)]);
    const own = new Map([...taskFolders(miseToml).flatMap((folder) => [...commandsIn(files, folder)]), ...tables]);
    return [...own].filter(([name]) => inherited.has(name)).sort().map(([name, where]) =>
        name in replaceable
            ? undefined
            : `${where} defines \`${name}\`, which the platform already gives: take it away: it is inherited. What this repository checks beside it is a command of its own, \`check:<name>\``,
    ).filter((loss) => loss !== undefined);
}

/**
 * What must stay equal in every repository and in the platform itself: the platforms that the tools are locked for,
 * no workflow that is not declared, no install without a lock, no fixed number of workers, and `.claude/` out of git.
 */
export function lostEverywhere(repository: string): string[] {
    return [...otherPlatforms(repository), ...strayWorkflows(repository), ...notHermetic(repository), ...notElastic(repository), ...claudeFolderInGit(repository)];
}

/** The folder that Claude Code keeps in a clone: settings and permissions of one person, what a session left. */
const claudeFolder = ".claude";

/**
 * `.claude/` is in no repository: git ignores it, and tracks nothing under it. The folder appears by itself in the
 * clone of whoever works with Claude Code, so a repository that does not ignore it shows it as new in every
 * `git status`, and one `git add` of a folder publishes what a person allowed on a machine.
 *
 * Git is asked, and the words of `.gitignore` are not read: any pattern that covers the folder passes, and a line that
 * a later one undoes does not. The person's own list of ignored files (`core.excludesFile`) is left out, or the check
 * would pass on the one machine and fail in the job. `.git/info/exclude` of a clone cannot be left out: a clone that
 * has the line there passes here and fails in the job, with the same message.
 *
 * It proves that a file placed in `.claude/` is ignored, not that every file is: `.claude/*` with an exception after it
 * passes until the excepted file is added, and then that file is named as tracked.
 */
function claudeFolderInGit(repository: string): string[] {
    const git = (args: string[], accept: number[]) => run("git", ["-c", `core.excludesFile=${devNull}`, ...args], { capture: true, cwd: repository, accept });
    const whose = "the folder that Claude Code keeps for one person on one machine";
    const losses: string[] = [];
    // --no-index: a tracked file is never said to be ignored, and what is tracked is the second question. 1: not ignored.
    if (git(["check-ignore", "--quiet", "--no-index", `${claudeFolder}/any-file`], [0, 1]).status === 1) {
        losses.push(`.gitignore does not make git ignore ${claudeFolder}/, ${whose}: add the line \`${claudeFolder}/\` to .gitignore`);
    }
    const tracked = git(["ls-files", "-z", "--", claudeFolder], [0]).output.split("\0").filter((path) => path !== "");
    if (tracked.length > 0) {
        losses.push(`${tracked[0]}${tracked.length > 1 ? ` (and ${tracked.length - 1} more)` : ""} is tracked by git, and ${claudeFolder}/ is ${whose}: run \`git rm -r --cached ${claudeFolder}\`, which keeps the files here and takes them out of the repository`);
    }
    return losses;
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
    losses.push(...sameRelease([commands, called].filter((each) => each !== undefined)), ...movingRefs(repository));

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
