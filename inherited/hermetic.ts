// Hermetic: what a job or a command installs is named by a lock, with a checksum, so the same commit installs the same
// files tomorrow. check:shape reads the workflows, the actions and the commands of a repository, line by line, and
// refuses an install that no lock names. It reads lines, not programs: what it cannot see is said in hermetic.md beside
// this file. It has no way to silence a line: a line refused wrongly is rewritten, and the rule is corrected here.
// The code of others that `.copied` lists is skipped, as the other checks skip it.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { copiedPatterns } from "../lib/copied.ts";
import { run } from "../lib/run.ts";

/** Where mise looks for the commands of a repository when its mise.toml names no folder. */
const usualTaskFolders = ["mise-tasks", ".mise/tasks", "mise/tasks", ".config/mise/tasks"];

/** The files of the repository that git tracks or would track, without the code of others. Sorted. */
export function ours(repository: string): string[] {
    const files = run("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { capture: true, cwd: repository })
        .output.split("\0")
        .filter((path) => path !== "" && existsSync(join(repository, path)));
    const theirs = files
        .filter((path) => path === ".copied" || path.endsWith("/.copied"))
        .flatMap((path) => copiedPatterns(readFileSync(join(repository, path), "utf8"), dirname(path)))
        .map((each) => new RegExp(each));
    return files.filter((path) => !theirs.some((each) => each.test(path))).sort();
}

/** What `includes` of mise.toml names in the repository itself, as paths from its root; nothing when it has no `includes`. */
function includedPaths(miseToml: string): string[] | undefined {
    const includes = /^\s*includes\s*=\s*\[([^\]]*)\]/m.exec(miseToml);
    if (includes === null) return undefined;
    return [...includes[1]!.matchAll(/"([^"]*)"/g)].map((found) => found[1]!).filter((path) => !path.includes("::")).map((path) => path.replace(/^\.\//, "").replace(/\/$/, ""));
}

/** The folders of the repository that hold its commands: those that `includes` of mise.toml names, or the usual ones. */
export function taskFolders(miseToml: string): string[] {
    return includedPaths(miseToml)?.filter((path) => !path.endsWith(".toml")) ?? usualTaskFolders;
}

/** The files that declare commands in tables: mise.toml, and each TOML file that its `includes` names. */
export function taskTables(miseToml: string): string[] {
    return ["mise.toml", ...(includedPaths(miseToml)?.filter((path) => path.endsWith(".toml")) ?? [])];
}

/** Whether a file of the repository holds commands: a table of them, or a file in one of their folders. */
export function holdsCommands(path: string, miseToml: string): boolean {
    return taskTables(miseToml).includes(path) || taskFolders(miseToml).some((folder) => path.startsWith(`${folder}/`));
}

export const isWorkflow = (path: string) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path);
export const isAction = (path: string) => /(^|\/)action\.ya?ml$/.test(path);

/** What `npx <name>` finds in node_modules after `npm ci`: the packages of every package-lock.json, and their programs. */
function lockedByNpm(repository: string, files: string[]): Set<string> {
    const names = new Set<string>();
    for (const path of files.filter((each) => each === "package-lock.json" || each.endsWith("/package-lock.json"))) {
        const lock = JSON.parse(readFileSync(join(repository, path), "utf8")) as { packages?: Record<string, { bin?: Record<string, string> | string }> };
        for (const [where, { bin }] of Object.entries(lock.packages ?? {})) {
            const name = where.slice(where.lastIndexOf("node_modules/") + "node_modules/".length);
            if (where !== "") names.add(name);
            if (typeof bin === "object") for (const program of Object.keys(bin)) names.add(program);
        }
    }
    return names;
}

/** The package that `npx` is asked for, without its version; nothing when the line does not say it in plain words. */
function askedOfNpx(words: string[]): string | undefined {
    for (let index = 0; index < words.length; index++) {
        const word = words[index]!;
        const next = words[index + 1];
        if (word === "--") return next;
        if (word === "-p" || word === "--package") return next;
        if (word.startsWith("--package=")) return word.slice("--package=".length);
        if (!word.startsWith("-")) return word;
    }
    return undefined;
}

const withoutVersion = (name: string) => (name.lastIndexOf("@") > 0 ? name.slice(0, name.lastIndexOf("@")) : name);

/** A word that only the run can give: an expression of GitHub, a variable of the shell. */
const isUnknown = (word: string) => word.includes("$");

/** Composer, as mise.toml names it: the release of its authors on GitHub. */
const COMPOSER = "github:composer/composer";

/** What `[tools]` of mise.toml says of a tool: the words after its `=`, nothing when it is not a tool. */
function asked(miseToml: string, tool: string): string | undefined {
    const table = /^\[tools\]\n((?:(?!\[)[^\n]*\n?)*)/m.exec(miseToml)?.[1] ?? "";
    return new RegExp(`^"${tool}"\\s*=(.*)$`, "m").exec(table)?.[1];
}

/**
 * The name of the Composer that `[tools]` of mise.toml brings: `composer` when the tool is given that name with
 * `bin = "composer"`, `composer.phar` as its authors release it, nothing when it is not a tool.
 */
export function composerOf(miseToml: string): string | undefined {
    const composer = asked(miseToml, COMPOSER);
    if (composer === undefined) return undefined;
    return /\bbin\s*=\s*"composer"/.test(composer) ? "composer" : "composer.phar";
}

/**
 * The programs that every machine has in a version of its own, and the tool that brings each one built already, with
 * the checksum of every package it is made of in mise.lock: the builds of conda-forge.
 */
const ofTheMachine = { php: "conda:php", rsync: "conda:rsync" } as const;

/** How to make one of them a tool. */
const asATool = (tool: string) => `add \`"${tool}" = "<version>"\` to \`[tools]\` of mise.toml and run \`mise lock\``;

/** The version that Composer gives a project when it finds none: with it, Composer does not ask git for the commit. */
const ROOT_VERSION = "COMPOSER_ROOT_VERSION=1.0.0";

/** A line that asks Composer to install what a composer.json names. */
const installsWithComposer = (line: string) => /(?<![\w./-])composer(\.phar)? (?:-\S+ )*install(?![\w-])/.test(line);

/** The rules for a line that starts programs, with its quotes, commas and brackets taken away. */
function installs(line: string, npm: Set<string>, miseToml: string): string[] {
    const found: string[] = [];
    const before = "(?<![\\w./-])";
    const options = "(?:-\\S+ )*";
    if (new RegExp(`${before}pip3? ${options}install(?![\\w-])`).test(line) && !line.includes("--require-hashes")) {
        found.push("`pip install` takes whatever version is newest today: install from a file that names every package with its hash, with `--require-hashes`, or make the program a tool in `[tools]` of mise.toml and run `mise lock`");
    }
    if (new RegExp(`${before}apt(?:-get)? ${options}install(?![\\w-])`).test(line)) {
        found.push("`apt install` takes whatever version the mirror has today: make the program a tool in `[tools]` of mise.toml and run `mise lock`");
    }
    if (new RegExp(`${before}npm ${options}(?:install|i|add)(?![\\w-])`).test(line)) {
        found.push("`npm install` may write another package-lock.json: write `npm ci`, which installs what package-lock.json names, or leave it to `mise run update`");
    }
    // A line may start it more than once: each time, the words up to the next program.
    for (const start of line.matchAll(new RegExp(`${before}npx `, "g"))) {
        const asked = askedOfNpx(line.slice(start.index + start[0].length).split(/[|;&]| npx /)[0]!.trim().split(" "));
        if (asked === undefined || isUnknown(asked)) continue;
        const name = withoutVersion(asked);
        if (!npm.has(name)) found.push(`\`npx ${name}\` downloads ${name}, which no package-lock.json names: add it to \`devDependencies\` of package.json and commit package-lock.json`);
    }
    // Composer as a tool of mise is the file that its authors release, with its checksum in mise.lock. Any other
    // `composer` is the one of the machine.
    const composer = new RegExp(`${before}(composer(?:\\.phar)?) ${options}(install|update|require)(?![\\w-])`).exec(line);
    if (composer && composer[1] !== composerOf(miseToml)) {
        found.push(`\`${composer[1]} ${composer[2]}\` runs the composer that the machine happens to have: add \`"${COMPOSER}" = { version = "<version>", bin = "composer" }\` to \`[tools]\` of mise.toml, run \`mise lock\`, and write \`composer ${composer[2]}\``);
    }
    // Composer is a PHP program: it runs on the `php` that it finds.
    if (composer && asked(miseToml, ofTheMachine.php) === undefined) {
        found.push(`\`${composer[1]} ${composer[2]}\` runs on the PHP that the machine happens to have: ${asATool(ofTheMachine.php)}`);
    }
    // Composer writes the commit and the branch of the repository in vendor/composer/installed.php unless it is told
    // a version, so two commits with the same sources would build other files.
    if (installsWithComposer(line) && !line.includes(ROOT_VERSION)) {
        found.push(`\`composer install\` writes the commit of the repository in vendor/composer/installed.php, so two commits never build the same files: write \`${ROOT_VERSION} composer install\``);
    }
    for (const [program, tool] of Object.entries(ofTheMachine)) {
        if (new RegExp(`${before}${program}(?= |$)`).test(line) && asked(miseToml, tool) === undefined) {
            found.push(`\`${program}\` is the one that the machine happens to have: ${asATool(tool)}`);
        }
    }
    const unlocked = new RegExp(`${before}(uvx|pipx run|pipx install|uv tool run|uv tool install)(?![\\w-])`).exec(line);
    if (unlocked) {
        found.push(`\`${unlocked[1]}\` reads no lock: make the program a tool in \`[tools]\` of mise.toml, as \`"pipx:<name>" = "<version>"\` with \`python\` and \`uv\`, and run \`mise lock\`, which writes the hash of every package`);
    }
    if (new RegExp(`${before}(?:curl|wget) .*\\| ?(?:sudo )?(?:ba|z|da|k)?sh(?![\\w-])`).test(line) || new RegExp(`${before}(?:ba|z)?sh < ?(?:curl|wget) `).test(line)) {
        found.push("a download is run as it comes, with no checksum: make the program a tool in `[tools]` of mise.toml and run `mise lock`");
    }
    return found;
}

/** The rules for a line of a workflow or of an action that names an action, a workflow or an image of others. */
function named(line: string): string[] {
    const uses = /^\s*(?:-\s*)?uses:\s*["']?([^\s"'#]+)/.exec(line)?.[1];
    if (uses !== undefined) {
        // A file of this repository (`./`), or of the repository of the workflow (`$/`), is at the commit that runs.
        if (uses.startsWith("./") || uses.startsWith("$/") || isUnknown(uses)) return [];
        if (uses.startsWith("docker://")) return pinnedImage(uses.slice("docker://".length));
        // An action or a workflow of others that follows a tag is refused by zizmor in check:workflows: one guard for
        // one promise. check-workflows.test.ts sees it refuse. The platform alone is named by a tag: shape.ts.
        return [];
    }
    const image = /^\s*(?:-\s*)?(?:image|container):\s*["']?([^\s"'#{]+)/.exec(line)?.[1];
    // An action built from its own Dockerfile is a file of this repository.
    if (image === undefined || isUnknown(image) || image.startsWith("./") || /(^|\/)Dockerfile$/.test(image)) return [];
    return pinnedImage(image.replace(/^docker:\/\//, ""));
}

function pinnedImage(image: string): string[] {
    if (/@sha256:[0-9a-f]{64}$/.test(image)) return [];
    return [`the image \`${image}\` follows a tag, which can move: write its digest, as in \`<image>:<version>@sha256:<64 characters>\``];
}

/** A JSON file of the repository as an object; an empty one when it is not JSON. */
function json(repository: string, path: string): Record<string, unknown> {
    try {
        const read: unknown = JSON.parse(readFileSync(join(repository, path), "utf8"));
        return typeof read === "object" && read !== null ? (read as Record<string, unknown>) : {};
    } catch {
        return {};
    }
}

interface ComposerPackage { name?: string; source?: { type?: string; reference?: string }; dist?: { shasum?: string } }

/**
 * What Composer would install without checking it. composer.lock names an archive for each package, and a checksum of
 * it only when the place it comes from publishes one: GitHub publishes none, and Composer then checks nothing
 * (composer 2.9.2, src/Composer/Downloader/FileDownloader.php, read 2026-12-24). It has no setting that refuses such a
 * package. With `preferred-install` set to `source` it asks git for the commit that composer.lock names instead, and
 * git names a commit by the hash of its files, so other files are another commit. The folder of a package is then a
 * checkout: export-packages.ts writes it for publishing.
 */
function notVerified(repository: string, composerJson: string, composerLock: string): string[] {
    const losses: string[] = [];
    const config = json(repository, composerJson).config as { "preferred-install"?: unknown } | undefined;
    if (config?.["preferred-install"] !== "source") {
        losses.push(`${composerJson}: Composer checks no archive that it downloads from GitHub, since composer.lock has no checksum for it: add \`"preferred-install": "source"\` to \`config\`, so that git fetches each package at the commit that composer.lock names, and copy \`vendor\` into what is built with \`mise run export-packages vendor <folder>\`, which leaves out \`.git\` and what a package does not export`);
    }
    const lock = json(repository, composerLock) as { packages?: ComposerPackage[]; "packages-dev"?: ComposerPackage[] };
    for (const { name, source, dist } of [...(lock.packages ?? []), ...(lock["packages-dev"] ?? [])]) {
        // A package with neither is a name for others, and installs no file.
        if (source === undefined && dist === undefined) continue;
        const byCommit = source?.type === "git" && /^[0-9a-f]{40}$/.test(source.reference ?? "");
        if (!byCommit && !dist?.shasum) {
            losses.push(`${composerLock}: ${name} comes with no commit of git and no checksum, so nothing checks its download: take it from a repository of git, or copy it here with Copybara`);
        }
    }
    return losses;
}

export const isComment = (line: string) => /^\s*(#|\/\/|\/?\*)/.test(line);

/**
 * Says what the repository in `repository` installs without a lock, one line for each, with the file and the line.
 * It reads the workflows, the actions, mise.toml, the files of commands that it includes and the folders of the
 * commands; and, where Composer installs, looks
 * for a composer.lock beside each composer.json, and in both for a way to check every package.
 */
export function notHermetic(repository: string): string[] {
    const files = ours(repository);
    const miseToml = existsSync(join(repository, "mise.toml")) ? readFileSync(join(repository, "mise.toml"), "utf8") : "";
    const npm = lockedByNpm(repository, files);
    const losses: string[] = [];
    let composerInstalls = false;
    for (const path of files) {
        const yaml = isWorkflow(path) || isAction(path);
        if (!yaml && !holdsCommands(path, miseToml)) continue;
        readFileSync(join(repository, path), "utf8").split("\n").forEach((line, index) => {
            if (isComment(line)) return;
            const plain = line.replace(/["'`,()[\]]/g, " ").replace(/\s+/g, " ");
            composerInstalls ||= installsWithComposer(plain);
            for (const loss of [...installs(plain, npm, miseToml), ...(yaml ? named(line) : [])]) losses.push(`${path}:${index + 1}: ${loss}`);
        });
    }
    // Which composer.json a line reads is for the run to know, so every one of the repository has its lock.
    if (composerInstalls) {
        for (const path of files.filter((each) => each === "composer.json" || each.endsWith("/composer.json"))) {
            const lock = path.replace(/json$/, "lock");
            if (!files.includes(lock)) {
                losses.push(`${path}: \`composer install\` finds no composer.lock beside this file and takes whatever versions are newest today: run \`composer update\` once and commit composer.lock`);
                continue;
            }
            losses.push(...notVerified(repository, path, lock));
        }
    }
    return losses;
}
