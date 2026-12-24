// Hermetic: what a job or a command installs is named by a lock, with a checksum, so the same commit installs the same
// files tomorrow. check:shape reads the workflows, the actions and the commands of a repository, line by line, and
// refuses an install that no lock names. It reads lines, not programs: what it cannot see is said in README.md beside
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

/** The folders of the repository that hold its commands: those that `includes` of mise.toml names, or the usual ones. */
export function taskFolders(miseToml: string): string[] {
    const includes = /^\s*includes\s*=\s*\[([^\]]*)\]/m.exec(miseToml);
    if (includes === null) return usualTaskFolders;
    return [...includes[1]!.matchAll(/"([^"]*)"/g)].map((found) => found[1]!).filter((folder) => !folder.includes("::")).map((folder) => folder.replace(/^\.\//, "").replace(/\/$/, ""));
}

const isWorkflow = (path: string) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path);
const isAction = (path: string) => /(^|\/)action\.ya?ml$/.test(path);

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

/**
 * The name of the Composer that `[tools]` of mise.toml brings: `composer` when the tool is given that name with
 * `bin = "composer"`, `composer.phar` as its authors release it, nothing when it is not a tool.
 */
export function composerOf(miseToml: string): string | undefined {
    const table = /^\[tools\]\n((?:(?!\[)[^\n]*\n?)*)/m.exec(miseToml)?.[1] ?? "";
    const asked = new RegExp(`^"${COMPOSER}"\\s*=(.*)$`, "m").exec(table)?.[1];
    if (asked === undefined) return undefined;
    return /\bbin\s*=\s*"composer"/.test(asked) ? "composer" : "composer.phar";
}

/** A line that asks Composer to install what a composer.json names. */
const installsWithComposer = (line: string) => /(?<![\w./-])composer(\.phar)? (?:-\S+ )*install(?![\w-])/.test(line);

/** The rules for a line that starts programs, with its quotes, commas and brackets taken away. */
function installs(line: string, npm: Set<string>, composer: string | undefined): string[] {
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
    const asked = new RegExp(`${before}(composer(?:\\.phar)?) ${options}(install|update|require)(?![\\w-])`).exec(line);
    if (asked && asked[1] !== composer) {
        found.push(`\`${asked[1]} ${asked[2]}\` runs the composer that the machine happens to have: add \`"${COMPOSER}" = { version = "<version>", bin = "composer" }\` to \`[tools]\` of mise.toml, run \`mise lock\`, and write \`composer ${asked[2]}\``);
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
        // An action or a workflow that follows a tag is refused by zizmor in check:workflows: one guard for one promise.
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

const isComment = (line: string) => /^\s*(#|\/\/|\/?\*)/.test(line);

/**
 * Says what the repository in `repository` installs without a lock, one line for each, with the file and the line.
 * It reads the workflows, the actions, mise.toml and the folders of the commands; and, where Composer installs, looks
 * for a composer.lock beside each composer.json.
 */
export function notHermetic(repository: string): string[] {
    const files = ours(repository);
    const miseToml = existsSync(join(repository, "mise.toml")) ? readFileSync(join(repository, "mise.toml"), "utf8") : "";
    const folders = taskFolders(miseToml);
    const npm = lockedByNpm(repository, files);
    const composer = composerOf(miseToml);
    const losses: string[] = [];
    let composerInstalls = false;
    for (const path of files) {
        const yaml = isWorkflow(path) || isAction(path);
        if (!yaml && path !== "mise.toml" && !folders.some((folder) => path.startsWith(`${folder}/`))) continue;
        readFileSync(join(repository, path), "utf8").split("\n").forEach((line, index) => {
            if (isComment(line)) return;
            const plain = line.replace(/["'`,()[\]]/g, " ").replace(/\s+/g, " ");
            composerInstalls ||= installsWithComposer(plain);
            for (const loss of [...installs(plain, npm, composer), ...(yaml ? named(line) : [])]) losses.push(`${path}:${index + 1}: ${loss}`);
        });
    }
    // Which composer.json a line reads is for the run to know, so every one of the repository has its lock.
    if (composerInstalls) {
        for (const path of files.filter((each) => each === "composer.json" || each.endsWith("/composer.json"))) {
            if (files.includes(path.replace(/json$/, "lock"))) continue;
            losses.push(`${path}: \`composer install\` finds no composer.lock beside this file and takes whatever versions are newest today: run \`composer update\` once and commit composer.lock`);
        }
    }
    return losses;
}
