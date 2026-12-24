import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { notHermetic } from "./hermetic.ts";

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
    spawnSync("git", ["init", "--quiet"], { cwd: folder });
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
    refuses({ "mise.toml": `[task_config]\nincludes = [\n  "commands",\n  "git::https://github.com/cocreiamo/platform.git//inherited/tasks?ref=${commit}", # v9.9.9\n]\n`, "commands/build.ts": `run("npm", ["install"]);\n` }, /^commands\/build\.ts:1: `npm install`/);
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

test("a download run as it comes is refused", () => {
    refuses(step("curl -fsSL https://example.com/install.sh | sh"), /^\.github\/workflows\/lifecycle\.yml:4: a download is run as it comes, with no checksum: make the program a tool in `\[tools\]` of mise\.toml and run `mise lock`$/);
    refuses(step("wget -qO- https://example.com/install | sudo bash -s -- -y"), /a download is run as it comes/);
    refuses(task("bash <(curl -s https://example.com/install)"), /a download is run as it comes/);
    accepts(step("curl --fail https://example.com/health | jq .status"));
});

test("an action or a called workflow that is not named by a commit is refused; a file of the same repository is not", () => {
    refuses(job("    steps:\n      - uses: actions/checkout@v7"), /^\.github\/workflows\/lifecycle\.yml:4: `uses: actions\/checkout@v7` follows a tag or a branch, which can move: write the commit, 40 characters, with the version after it, as in `@<commit> # v1\.2\.3`$/);
    refuses(job("    uses: somebody/workflows/.github/workflows/build.yml@main"), /`uses: somebody\/workflows\/\.github\/workflows\/build\.yml@main` follows a tag or a branch/);
    refuses({ "deploy/action.yml": "runs:\n  using: composite\n  steps:\n    - uses: actions/setup-node@v6\n" }, /^deploy\/action\.yml:4: `uses: actions\/setup-node@v6`/);
    accepts(job(`    steps:\n      - uses: actions/checkout@${commit} # v7.0.1\n      - uses: ./.github/actions/mise\n      - uses: $/cache`));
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
