import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { notHermetic } from "./hermetic.ts";
import { runInTest } from "../lib/run-in-test.ts";

const commit = "1".repeat(40);
const digest = `sha256:${"a".repeat(64)}`;

/** A package-lock.json that names these packages, each with its programs. */
const packageLock = (packages: Record<string, string[]>) => JSON.stringify({
    lockfileVersion: 3,
    packages: { "": { name: "a-site" }, ...Object.fromEntries(Object.entries(packages).map(([name, programs]) => [`node_modules/${name}`, { version: "1.0.0", bin: Object.fromEntries(programs.map((program) => [program, `bin/${program}`])) }])) },
});

/** What the check says of a repository with these files. */
function said(files: Record<string, string>): string[] {
    const folder = mkdtempSync(join(tmpdir(), "hermetic-"));
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(folder, path)), { recursive: true });
        writeFileSync(join(folder, path), text);
    }
    runInTest("git", ["init", "--quiet"], { cwd: folder });
    const losses = notHermetic(folder);
    rmSync(folder, { recursive: true });
    return losses;
}

const task = (run: string) => ({ "mise.toml": `[tasks.build]\nrun = ${JSON.stringify(run)}\n` });
const step = (run: string) => ({ ".github/workflows/lifecycle.yml": `jobs:\n  one:\n    steps:\n      - run: ${run}\n` });
const job = (line: string) => ({ ".github/workflows/lifecycle.yml": `jobs:\n  one:\n${line}\n` });

function refuses(files: Record<string, string>, says: RegExp): void {
    const losses = said(files);
    assert.equal(losses.length, 1, losses.join("\n"));
    assert.match(losses[0]!, says);
}

function accepts(files: Record<string, string>): void {
    assert.deepEqual(said(files), []);
}

test("pip install without --require-hashes is refused, in a command and in a workflow, with the file and the line", () => {
    refuses(task("pip install x"), /^mise\.toml:2: `pip install` takes whatever version is newest today: install from a file that names every package with its hash, with `--require-hashes`, or make the program a tool in `\[tools\]` of mise\.toml and run `mise lock`$/);
    refuses(step("python -m pip install --upgrade x"), /^\.github\/workflows\/lifecycle\.yml:4: `pip install`/);
    refuses(step("pip3 --quiet install -r requirements.txt"), /`pip install`/);
    accepts(task("pip install --require-hashes -r requirements.txt"));
});

test("a command written as a list of words, as lib/run.ts takes it, is read as well", () => {
    refuses({ "mise-tasks/build.ts": `#!/usr/bin/env node\nrun("pip", ["install", "x"]);\n` }, /^mise-tasks\/build\.ts:2: `pip install`/);
    refuses({ "mise.toml": `[task_config]\nincludes = [\n  "commands",\n  "git::https://github.com/cocreiamo/platform.git//inherited/tasks?ref=v9.9.9",\n]\n`, "commands/build.ts": `run("npm", ["install"]);\n` }, /^commands\/build\.ts:1: `npm install`/);
});

test("a file of commands that `includes` names is read as mise.toml is", () => {
    const included = (run: string) => ({ "mise.toml": `[task_config]\nincludes = ["mise-tasks", "site/tasks.toml"]\n`, "site/tasks.toml": `["site:build"]\nrun = ${JSON.stringify(run)}\n` });
    refuses(included("npm install"), /^site\/tasks\.toml:2: `npm install`/);
    accepts(included("npm ci"));
    // A TOML file that no `includes` names declares no command.
    accepts({ "mise.toml": `[task_config]\nincludes = ["mise-tasks"]\n`, "site/tasks.toml": `["site:build"]\nrun = "npm install"\n` });
});

test("apt install is refused", () => {
    refuses(step("sudo apt-get install -y jq"), /^\.github\/workflows\/lifecycle\.yml:4: `apt install` takes whatever version the mirror has today: make the program a tool in `\[tools\]` of mise\.toml and run `mise lock`$/);
    refuses(task("apt install jq"), /`apt install`/);
});

test("npm install is refused, npm ci is not", () => {
    refuses(task("npm install"), /^mise\.toml:2: `npm install` may write another package-lock\.json: write `npm ci`, which installs what package-lock\.json names, or leave it to `mise run update`$/);
    refuses(step("npm i --no-save eslint"), /`npm install`/);
    accepts(task("npm ci --ignore-scripts"));
    accepts(task("npm run install-fonts"));
});

test("npx of a package that no package-lock.json names is refused; of one that a lock names, by its name or by its program, is not", () => {
    refuses(task("npx @11ty/eleventy"), /^mise\.toml:2: `npx @11ty\/eleventy` downloads @11ty\/eleventy, which no package-lock\.json names: add it to `devDependencies` of package\.json and commit package-lock\.json$/);
    refuses({ ...task("npx --yes cowsay@1.6.0 hello"), "package-lock.json": packageLock({ typescript: ["tsc", "tsserver"] }) }, /`npx cowsay`/);
    accepts({ ...task("npx @11ty/eleventy --serve"), "package-lock.json": packageLock({ "@11ty/eleventy": ["eleventy"] }) });
    accepts({ ...task("npx tsc -p services"), "package-lock.json": packageLock({ typescript: ["tsc", "tsserver"] }) });
    // A project in a folder of the root has its lock there.
    accepts({ ...task("npx tailwindcss -i in.css"), "www/package-lock.json": packageLock({ "@tailwindcss/cli": ["tailwindcss"] }) });
});

test("every npx of a line is read", () => {
    const losses = said({ "mise.toml": `[tasks.build]\nrun = ["npx tsc", "npx cowsay", "npx tsc && npx figlet x"]\n`, "package-lock.json": packageLock({ typescript: ["tsc"] }) });
    assert.deepEqual(losses.map((loss) => /`npx (\S+)`/.exec(loss)![1]), ["cowsay", "figlet"]);
});

test("uvx and pipx run are refused: they read no lock", () => {
    refuses(task("uvx reuse@6.3.0 lint"), /^mise\.toml:2: `uvx` reads no lock: make the program a tool in `\[tools\]` of mise\.toml, as `"pipx:<name>" = "<version>"` with `python` and `uv`, and run `mise lock`, which writes the hash of every package$/);
    refuses(step("pipx run black ."), /`pipx run` reads no lock/);
    refuses(step("uv tool run ruff"), /`uv tool run` reads no lock/);
});

const COMPOSER = '"github:composer/composer" = { version = "2.9.2", bin = "composer" }';
const PHP = '"conda:php" = "8.5.14"';
/** A composer.json that asks git for each package, and a composer.lock whose packages are named by a commit. */
const verified = {
    "composer.json": `{ "config": { "preferred-install": "source" } }\n`,
    "composer.lock": JSON.stringify({ packages: [{ name: "a/b", source: { type: "git", reference: commit }, dist: { shasum: "" } }], "packages-dev": [] }),
};
/** A repository that runs Composer with nothing of the machine, but for what `tools` and `more` change. */
const withComposer = (run: string, more: Record<string, string> = {}, tools = `${COMPOSER}\n${PHP}`) => ({
    "mise.toml": `[tasks.build]\nrun = ${JSON.stringify(run)}\n\n[tools]\nnode = "26"\n${tools}\n\n[env]\nA = "1"\n`,
    ...verified, ...more,
});
const install = "COMPOSER_ROOT_VERSION=1.0.0 composer install";

test("composer of the machine is refused; the composer that mise.toml names as a tool is not", () => {
    // Seen in the WordPress repositories (2026-12-24): their build ran `composer install` with whatever composer the
    // runner had.
    refuses(withComposer(`${install} --no-dev --optimize-autoloader --no-interaction --quiet`, {}, PHP), /^mise\.toml:2: `composer install` runs the composer that the machine happens to have: add `"github:composer\/composer" = \{ version = "<version>", bin = "composer" \}` to `\[tools\]` of mise\.toml, run `mise lock`, and write `composer install`$/);
    refuses({ ...step("composer update"), "mise.toml": `[tools]\n${PHP}\n` }, /lifecycle\.yml:4: `composer update`/);
    refuses({ "mise.toml": `[tools]\n${PHP}\n`, "mise-tasks/add.ts": `run("composer", ["require", "a/b"]);\n` }, /^mise-tasks\/add\.ts:1: `composer require`/);
    accepts(withComposer(`${install} --no-dev`));
    accepts(withComposer("composer --working-dir=wp-content update"));
    // What mise does with the tool (mise 2026.12.8, tried 2026-12-24): without `bin`, the program keeps the name of
    // the released file, composer.phar, and a bare `composer` is still the one of the machine.
    refuses(withComposer(install, {}, `"github:composer/composer" = "2.9.2"\n${PHP}`), /`composer install` runs the composer that the machine happens to have/);
    accepts(withComposer(`${install.replace("composer", "composer.phar")}`, {}, `"github:composer/composer" = "2.9.2"\n${PHP}`));
    refuses(withComposer(`${install.replace("composer", "composer.phar")}`), /`composer\.phar install` runs the composer that the machine happens to have/);
    // A tool of another table is not a tool.
    refuses({ "mise.toml": `[tasks.build]\nrun = "${install}"\n\n[tools]\nnode = "26"\n${PHP}\n\n[env]\n${COMPOSER}\n`, ...verified }, /runs the composer that the machine/);
    // Other words of Composer install nothing.
    accepts(task("composer validate && composer dump-autoload"));
});

test("composer on the PHP of the machine is refused; on the PHP that mise.toml names as a tool it is not", () => {
    // The same repositories, the day after: Composer was locked, and ran on whatever PHP the runner had.
    refuses(withComposer(install, {}, COMPOSER), /^mise\.toml:2: `composer install` runs on the PHP that the machine happens to have: add `"conda:php" = "<version>"` to `\[tools\]` of mise\.toml and run `mise lock`$/);
    refuses(withComposer("composer update", {}, COMPOSER), /`composer update` runs on the PHP that the machine/);
    // The PHP that mise builds from its source on each machine is not the same file on two of them.
    const built = said(withComposer(install, {}, `${COMPOSER}\nphp = "8.5.14"`));
    assert.equal(built.length, 2, built.join("\n"));
    assert.match(built[0]!, /^mise\.toml:2: `composer install` runs on the PHP that the machine happens to have/);
    assert.match(built[1]!, /^mise\.toml:7: `php` is the one that the machine happens to have/);
});

test("php and rsync of the machine are refused; those that mise.toml names as tools are not", () => {
    // Their build also copied the theme with whatever rsync the runner had.
    refuses(task("rsync --archive --delete theme vendor '{{config_root}}/site/_theme/'"), /^mise\.toml:2: `rsync` is the one that the machine happens to have: add `"conda:rsync" = "<version>"` to `\[tools\]` of mise\.toml and run `mise lock`$/);
    refuses(step("php -l theme/functions.php"), /^\.github\/workflows\/lifecycle\.yml:4: `php` is the one that the machine happens to have: add `"conda:php" = "<version>"` to `\[tools\]` of mise\.toml and run `mise lock`$/);
    refuses({ "mise.toml": "", "mise-tasks/send.ts": `run("rsync", ["--archive", from, to]);\n` }, /^mise-tasks\/send\.ts:1: `rsync` is the one/);
    refuses(task("find . -name '*.php' -exec php -l {} +"), /`php` is the one/);
    accepts({ "mise.toml": `[tasks.build]\nrun = ["php -l theme/functions.php", "rsync --archive theme built/"]\n\n[tools]\n"conda:php" = "8.5.14"\n"conda:rsync" = "3.5.2"\n` });
    // Each needs its own tool.
    refuses({ "mise.toml": `[tasks.build]\nrun = ["php -l theme/functions.php", "rsync --archive theme built/"]\n\n[tools]\n"conda:php" = "8.5.14"\n` }, /`rsync` is the one/);
    // A file that ends in .php, a folder and a setting with these names start no program.
    accepts(task("ls theme/functions.php php/ rsync-logs/ && echo --php=8 /usr/share/php x.rsync"));
});

test("composer install that would write the commit of the repository in what it builds is refused", () => {
    // In the same repositories vendor/composer/installed.php held the commit and the branch, so every publish
    // changed a file of the theme that no source had changed.
    refuses(withComposer("composer install --no-dev"), /^mise\.toml:2: `composer install` writes the commit of the repository in vendor\/composer\/installed\.php, so two commits never build the same files: write `COMPOSER_ROOT_VERSION=1\.0\.0 composer install`$/);
    accepts(withComposer("COMPOSER_ROOT_VERSION=1.0.0 composer --working-dir=theme install --no-dev"));
    // Only what installs writes that file.
    accepts(withComposer("composer update"));
});

test("composer install without a composer.lock beside the composer.json is refused, wherever the file is", () => {
    // The same repositories had a composer.json and no lock: each build took the newest versions of that day.
    const losses = said(withComposer(install, { "wp-content/composer.json": "{}\n", "site/composer.json": verified["composer.json"], "site/composer.lock": verified["composer.lock"] }));
    assert.deepEqual(losses, ["wp-content/composer.json: `composer install` finds no composer.lock beside this file and takes whatever versions are newest today: run `composer update` once and commit composer.lock"]);
    // A composer.json that nothing here installs is not a loss: a library has no lock.
    accepts({ ...task("true"), "composer.json": "{}\n" });
    // A lock that git ignores is not there for the next clone.
    refuses(withComposer(install, { ".gitignore": "composer.lock\n" }), /^composer\.json: `composer install` finds no composer\.lock/);
});

test("composer install of archives that nothing checks is refused; of commits that git checks it is not", () => {
    // One of the same repositories: every package of its composer.lock came from GitHub with `"shasum": ""`, and
    // Composer installed the archives as they came.
    refuses(withComposer(install, { "composer.json": "{}\n" }), /^composer\.json: Composer checks no archive that it downloads from GitHub, since composer\.lock has no checksum for it: add `"preferred-install": "source"` to `config`, so that git fetches each package at the commit that composer\.lock names, and copy `vendor` into what is built with `mise run export-packages vendor <folder>`, which leaves out `\.git` and what a package does not export$/);
    refuses(withComposer(install, { "composer.json": `{ "config": { "preferred-install": "dist" } }\n` }), /^composer\.json: Composer checks no archive/);
    const lock = (packages: object[], dev: object[] = []) => ({ "composer.lock": JSON.stringify({ packages, "packages-dev": dev }) });
    // An archive with no repository of git behind it, and no checksum: a tool of development as well.
    refuses(withComposer(install, lock([{ name: "a/zip", dist: { type: "zip", url: "https://example.com/a.zip", shasum: "" } }])), /^composer\.lock: a\/zip comes with no commit of git and no checksum, so nothing checks its download: take it from a repository of git, or copy it here with Copybara$/);
    refuses(withComposer(install, lock([], [{ name: "a/branch", source: { type: "git", reference: "main" }, dist: { shasum: "" } }])), /^composer\.lock: a\/branch comes with no commit/);
    refuses(withComposer(install, lock([{ name: "a/hg", source: { type: "hg", reference: commit } }])), /^composer\.lock: a\/hg comes with no commit/);
    // Composer does check an archive that has a checksum, and a package of no files downloads nothing.
    accepts(withComposer(install, lock([{ name: "a/zip", dist: { type: "zip", url: "https://example.com/a.zip", shasum: "da39a3ee5e6b4b0d3255bfef95601890afd80709" } }, { name: "a/name-only", type: "metapackage" }])));
});

test("a download run as it comes is refused", () => {
    refuses(step("curl -fsSL https://example.com/install.sh | sh"), /^\.github\/workflows\/lifecycle\.yml:4: a download is run as it comes, with no checksum: make the program a tool in `\[tools\]` of mise\.toml and run `mise lock`$/);
    refuses(step("wget -qO- https://example.com/install | sudo bash -s -- -y"), /a download is run as it comes/);
    refuses(task("bash <(curl -s https://example.com/install)"), /a download is run as it comes/);
    accepts(step("curl --fail https://example.com/health | jq .status"));
});

test("an action or a called workflow is left to zizmor, which refuses one that follows a tag", () => {
    accepts(job(`    steps:\n      - uses: actions/checkout@v7\n      - uses: actions/checkout@${commit} # v7.0.1\n      - uses: ./.github/actions/mise\n      - uses: $/cache`));
});

test("a container image that is not named by its digest is refused", () => {
    refuses(job("    container: node:24"), /^\.github\/workflows\/lifecycle\.yml:3: the image `node:24` follows a tag, which can move: write its digest, as in `<image>:<version>@sha256:<64 characters>`$/);
    refuses(job("    services:\n      db:\n        image: postgres:18"), /the image `postgres:18`/);
    refuses(job("    steps:\n      - uses: docker://alpine:3.23"), /the image `alpine:3\.23`/);
    accepts(job(`    container:\n      image: node:24@${digest}\n    steps:\n      - uses: docker://alpine:3.23@${digest}`));
    accepts({ "deploy/action.yml": "runs:\n  using: docker\n  image: Dockerfile\n" });
});

test("a comment, and the code of others that .copied lists, are not read", () => {
    accepts({ "mise.toml": `# Not \`pip install x\`: it is locked.\n[tasks.build]\nrun = "true"\n`, "mise-tasks/build.ts": `// npm install would write the lock again.\n` });
    accepts({ ".copied": "upstream/\n", "upstream/.github/workflows/deploy.yml": "jobs:\n  one:\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm install\n", "upstream/action.yml": "runs:\n  steps:\n    - run: pip install x\n" });
});

test("what is not a workflow, an action or a command of the repository is not read", () => {
    accepts({ "README.md": "Run `npm install` first.\n", "docs/setup.sh": "pip install x\n", "package.json": `{ "scripts": { "prepare": "npm install" } }\n` });
});
