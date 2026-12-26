import assert from "node:assert/strict";
import { accessSync, constants, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { runInTest } from "../lib/run-in-test.ts";
import { lostEverywhere } from "./shape.ts";

const platform = join(import.meta.dirname, "..");
const task = join(import.meta.dirname, "tasks/check/shape.ts");

const commit = "1".repeat(40);
const older = "2".repeat(40);
/** The two places that name the platform, each with what follows `ref=` or `@` to the end of the line. */
const include = (at = 'v9.9.9",') => `  "git::https://github.com/cocreiamo/platform.git//inherited/tasks?ref=${at}`;
const call = (at = "v9.9.9") => `    uses: cocreiamo/platform/.github/workflows/lifecycle.yml@${at}`;
const scorecard = readFileSync(join(platform, ".github/workflows/scorecard.yml"), "utf8");
const security = readFileSync(join(platform, "SECURITY.md"), "utf8");

/** A repository as cocreiamo/template makes it. */
const made: Record<string, string> = {
    "README.md": "# <name>\n",
    "LICENSE": "All rights reserved.\n",
    ".gitignore": "node_modules/\n.claude/\n",
    "REUSE.toml": `version = 1\n\n[[annotations]]\npath = "**"\nprecedence = "aggregate"\nSPDX-FileCopyrightText = "2026 Somebody"\nSPDX-License-Identifier = "LicenseRef-Ours"\n`,
    "LICENSES/LicenseRef-Ours.txt": "All rights reserved.\n",
    "mise.toml": `min_version = "2026.12.5"\n\n[settings]\nexperimental = true\nlockfile = true\nlockfile_platforms = ["linux-x64"]\n\n[task_config]\nincludes = [\n  "mise-tasks",\n${include()}\n]\n\n[tools]\nnode = "26"\n`,
    ".github/workflows/lifecycle.yml": `name: lifecycle\non:\n  pull_request:\n  push:\n    branches: [main]\n\npermissions: {}\n\njobs:\n  lifecycle:\n${call()}\n`,
    "SECURITY.md": security,
    ".github/workflows/scorecard.yml": scorecard,
};

/** Runs the check in a repository with these files in place of those of `made`; null takes a file away. */
function check(changed: Record<string, string | null> = {}, { added = [] as string[] } = {}): { status: number; output: string } {
    const folder = mkdtempSync(join(tmpdir(), "check-shape-"));
    for (const [path, text] of Object.entries({ ...made, ...changed })) {
        if (text === null) continue;
        mkdirSync(dirname(join(folder, path)), { recursive: true });
        writeFileSync(join(folder, path), text);
    }
    // The check asks git which files are of the repository; none needs to be committed.
    runInTest("git", ["init", "--quiet"], { cwd: folder });
    // What somebody added although git ignores it: `git add --force`.
    if (added.length > 0) assert.equal(runInTest("git", ["add", "--force", "--", ...added], { cwd: folder }).status, 0);
    const { status, output } = runInTest("node", [task], { cwd: folder });
    rmSync(folder, { recursive: true });
    return { status, output };
}

function passes(changed: Record<string, string | null> = {}): void {
    const { status, output } = check(changed);
    assert.equal(status, 0, output);
    assert.equal(output, "");
}

function fails(changed: Record<string, string | null>, says: RegExp, options: { added?: string[] } = {}): void {
    const { status, output } = check(changed, options);
    assert.equal(status, 1, output);
    assert.match(output, says);
}

const miseToml = made["mise.toml"]!;
const lifecycle = made[".github/workflows/lifecycle.yml"]!;

test("a repository as the template makes it passes", () => {
    passes();
});

for (const path of ["README.md", "LICENSE", ".gitignore", "REUSE.toml", "mise.toml", ".github/workflows/lifecycle.yml"]) {
    test(`without ${path} it fails, and says which file to bring back`, () => {
        fails({ [path]: null }, new RegExp(`^${path.replaceAll(".", "\\.")} is missing: copy it from https://github\\.com/cocreiamo/template and adapt it$`, "m"));
    });
}

for (const path of ["SECURITY.md", ".github/workflows/scorecard.yml"]) {
    test(`without ${path} it fails, public or private: every repository has the same files`, () => {
        fails({ [path]: null }, new RegExp(`^${path.replaceAll(".", "\\.")} is missing: copy it from https://github\\.com/cocreiamo/template$`, "m"));
    });
}

test("a SECURITY.md with words of its own fails: the policy is one, written once", () => {
    fails({ "SECURITY.md": `${security}\nWrite to somebody else.\n` }, /^SECURITY\.md is not the one of the platform: copy SECURITY\.md of cocreiamo\/platform over it/m);
});

test("the policy names no forge: it points to security.txt", () => {
    assert.match(security, /\.well-known\/security\.txt/);
    assert.doesNotMatch(security, /github/i);
});

test("a scorecard.yml that is not the one of the platform to the letter fails", () => {
    fails({ ".github/workflows/scorecard.yml": scorecard.replace("publish_results: true", "publish_results: false") }, /^\.github\/workflows\/scorecard\.yml is not the one of the platform: copy \.github\/workflows\/scorecard\.yml of cocreiamo\/platform over it/m);
    fails({ ".github/workflows/scorecard.yml": `# Ours.\n${scorecard}` }, /^\.github\/workflows\/scorecard\.yml is not the one of the platform/m);
});

test("mise.toml that does not include the commands of the platform fails", () => {
    fails({ "mise.toml": miseToml.replace(`${include()}\n`, "") }, /^mise\.toml does not include inherited\/tasks of the platform: add this line to `includes` of \[task_config\]: "git::https:\/\/github\.com\/cocreiamo\/platform\.git\/\/inherited\/tasks\?ref=<version>", where `<version>` is the tag of a release, as `v1\.2\.3`$/m);
});

test("mise.toml that still includes the tools of the platform, as before version 5, fails, and says what to do", () => {
    const before = `include = [\n  "git::https://github.com/cocreiamo/platform.git//inherited/mise.toml?ref=v9.9.9",\n]\n${miseToml}`;
    fails({ "mise.toml": before }, /^mise\.toml still includes inherited\/mise\.toml of the platform, which is no longer there: remove that line, give `\[tools\]` a `node` if it has none, and run `mise lock`$/m);
});

const INCLUDE = "mise\\.toml follows inherited/tasks at";
const CALL = "\\.github/workflows/lifecycle\\.yml calls the platform at";
const HOW = "name the release by its tag, three numbers, and not by a commit or a branch: write";
const includeOf = (version: string) => `\`"git::https://github\\.com/cocreiamo/platform\\.git//inherited/tasks\\?ref=${version}",\``;
const callOf = (version: string) => `\`uses: cocreiamo/platform/\\.github/workflows/lifecycle\\.yml@${version}\``;
const ANY = ", where `<version>` is that tag, as `v1\\.2\\.3`";
const path = ".github/workflows/lifecycle.yml";

test("the platform named by a commit fails in each place, and the message gives the line to write with the tag", () => {
    // What every repository had until v9: the commit of the release, and its version in a comment.
    fails({ "mise.toml": miseToml.replace(include(), include(`${commit}", # v9.9.9`)) }, new RegExp(`^${INCLUDE} "1{40}": ${HOW} ${includeOf("v9\\.9\\.9")}$`, "m"));
    fails({ [path]: lifecycle.replace(call(), call(`${commit} # v9.9.9`)) }, new RegExp(`^${CALL} "1{40}": ${HOW} ${callOf("v9\\.9\\.9")}$`, "m"));
    // Both by a commit, as a repository that the migration did not move: each line is given, with the version it had beside it.
    const both = check({ "mise.toml": miseToml.replace(include(), include(`${commit}", # v9.9.8`)), [path]: lifecycle.replace(call(), call(`${commit} # v9.9.8`)) });
    assert.equal(both.status, 1, both.output);
    assert.match(both.output, new RegExp(`^${INCLUDE} "1{40}": ${HOW} ${includeOf("v9\\.9\\.8")}$`, "m"));
    assert.match(both.output, new RegExp(`^${CALL} "1{40}": ${HOW} ${callOf("v9\\.9\\.8")}$`, "m"));
    // A commit with nothing beside it, and no other place to learn the release from.
    fails({ "mise.toml": miseToml.replace(include(), include(`${commit}",`)), [path]: lifecycle.replace(call(), call(commit)) }, new RegExp(`^${INCLUDE} "1{40}": ${HOW} ${includeOf("<version>")}${ANY}$`, "m"));
});

test("the platform named by a branch fails in each place", () => {
    fails({ "mise.toml": miseToml.replace(include(), include('develop",')) }, new RegExp(`^${INCLUDE} "develop": ${HOW} ${includeOf("v9\\.9\\.9")}$`, "m"));
    fails({ [path]: lifecycle.replace(call(), call("main")) }, new RegExp(`^${CALL} "main": ${HOW} ${callOf("v9\\.9\\.9")}$`, "m"));
});

test("a tag that is not a release of exactly three numbers fails: one that moves, one made before a release", () => {
    for (const tag of ["v9", "v9.9", "v9.9.9.9", "9.9.9", "v9.9.9-rc.1", "v9.9.x", "latest"]) {
        fails({ [path]: lifecycle.replace(call(), call(tag)) }, new RegExp(`^${CALL} "${tag.replaceAll(".", "\\.")}": ${HOW} ${callOf("v9\\.9\\.9")}$`, "m"));
        fails({ "mise.toml": miseToml.replace(include(), include(`${tag}",`)) }, new RegExp(`^${INCLUDE} "${tag.replaceAll(".", "\\.")}": ${HOW} ${includeOf("v9\\.9\\.9")}$`, "m"));
    }
});

test("two places that name different releases fail, and the message gives both lines with the newer one", () => {
    const says = (commands: string, workflow: string, newer: string) => new RegExp(
        `^The two places that name the platform disagree: write the same release in both, the newer of the two\\.\\n` +
        `  mise\\.toml names ${commands}: write ${includeOf(newer)}\\n  \\.github/workflows/lifecycle\\.yml names ${workflow}: write ${callOf(newer)}$`, "m");
    fails({ "mise.toml": miseToml.replace(include(), include('v9.9.8",')) }, says("v9\\.9\\.8", "v9\\.9\\.9", "v9\\.9\\.9"));
    fails({ [path]: lifecycle.replace(call(), call("v9.9.8")) }, says("v9\\.9\\.9", "v9\\.9\\.8", "v9\\.9\\.9"));
    // Newer by its numbers, not by its letters.
    fails({ [path]: lifecycle.replace(call(), call("v9.10.0")) }, says("v9\\.9\\.9", "v9\\.10\\.0", "v9\\.10\\.0"));
});

test("two places that agree on a release that is not the newest pass", () => {
    passes({ "mise.toml": miseToml.replace(include(), include('v9.9.8",')), [path]: lifecycle.replace(call(), call("v9.9.8")) });
});

test("a comment after the tag, or no comma after the last include, changes nothing", () => {
    passes({ "mise.toml": miseToml.replace(include(), include('v9.9.9" # the commands of the platform')), [path]: lifecycle.replace(call(), call("v9.9.9 # the platform")) });
});

test("any other workflow or action of the platform named by a branch or by a tag that is no release fails, with the file and the line", () => {
    // check:workflows lets zizmor accept a tag for the platform, and zizmor cannot tell a tag from a branch: this rule can.
    const other = (at: string) => `name: catalog\non: [pull_request]\npermissions: {}\njobs:\n  catalog:\n    uses: cocreiamo/platform/.github/workflows/verify.yml@${at}\n`;
    const declared = { ".github/own-workflows": "catalog.yml: the catalog is verified against the schema of its standard\n" };
    const says = (where: string, what: string, at: string) => new RegExp(`^${where}: \`${what}\` of the platform is named at "${at}", which is not a release: write \`uses: ${what}@<version>\`, where \`<version>\` is the tag of a release, as \`v1\\.2\\.3\`$`, "m");
    for (const at of ["main", "develop", "v9", "v9.9.9-rc.1"]) {
        fails({ ...declared, ".github/workflows/catalog.yml": other(at) }, says("\\.github/workflows/catalog\\.yml:6", "cocreiamo/platform/\\.github/workflows/verify\\.yml", at.replaceAll(".", "\\.")));
    }
    fails({ "build/action.yml": `name: Build\ndescription: Builds.\nruns:\n  using: composite\n  steps:\n    - uses: cocreiamo/platform/cache@main\n` }, says("build/action\\.yml:6", "cocreiamo/platform/cache", "main"));
    // A release, the one that the repository follows or another, and a commit, which nobody can move, pass.
    for (const at of ["v9.9.9", "v9.9.8", `${older} # v9.9.8`, older]) passes({ ...declared, ".github/workflows/catalog.yml": other(at) });
    // A line in a comment calls nothing.
    passes({ ...declared, ".github/workflows/catalog.yml": `${other("v9.9.9")}#   uses: cocreiamo/platform/.github/workflows/verify.yml@main\n` });
});

test("an entry workflow that does not call lifecycle.yml of the platform fails", () => {
    fails({ ".github/workflows/lifecycle.yml": lifecycle.replace(call(), "    uses: cocreiamo/platform/.github/workflows/verify.yml@v9.9.9") }, /^\.github\/workflows\/lifecycle\.yml does not call the platform: give its job `uses: cocreiamo\/platform\/\.github\/workflows\/lifecycle\.yml@<version>`, where `<version>` is the tag of a release, as `v1\.2\.3`, as in /m);
    fails({ ".github/workflows/lifecycle.yml": lifecycle.replace(call(), `#${call()}\n    runs-on: ubuntu-24.04`) }, /^\.github\/workflows\/lifecycle\.yml does not call the platform/m);
});

test("lifecycle.yml of the platform called twice fails: a repository has one entry workflow", () => {
    fails({ ".github/workflows/lifecycle.yml": `${lifecycle}  again:\n${call()}\n` }, /^\.github\/workflows\/lifecycle\.yml calls lifecycle\.yml of the platform 2 times: keep one job that calls it/m);
    fails({ ".github/workflows/nightly.yml": lifecycle, ".github/own-workflows": "nightly.yml: it runs at night\n" }, /^\.github\/workflows\/nightly\.yml calls lifecycle\.yml of the platform too: \.github\/workflows\/lifecycle\.yml is the one entry workflow, move what it starts there/m);
});

test("a job that calls the platform under another name than `lifecycle` fails, and the message gives the line to write", () => {
    // The rules of a repository and its merge queue wait for `lifecycle / verify / Verify`. GitHub names that check
    // after the calling job: under another name it is never reported, and the queue waits for ever, in silence.
    const says = (name: string) => new RegExp(`^\\.github/workflows/lifecycle\\.yml names the job that calls the platform \`${name}\`: write \`  lifecycle:\` on the line above its \`uses:\`, and no \`name:\` in the job\\. The rules of the repository wait for the check \`lifecycle / verify / Verify\`: a job with another name never reports it, and no pull request is merged$`, "m");
    fails({ [path]: lifecycle.replace("  lifecycle:\n", "  ci:\n") }, says("ci"));
    // GitHub takes `name:` when the job has one, above or below `uses:`.
    fails({ [path]: lifecycle.replace(call(), `    name: Everything\n${call()}`) }, says("Everything"));
    fails({ [path]: `${lifecycle}    name: "Verify and publish" # as the others\n` }, says("Verify and publish"));
    // The name of another job is its own, and a `name:` inside `with:` is not the name of the job.
    passes({ [path]: `${lifecycle.replace("  lifecycle:\n", "  lifecycle: # the one job\n")}    with:\n      name: something\n  another:\n    name: Another\n    runs-on: ubuntu-24.04\n    steps: [{ run: "true" }]\n` });
    passes({ [path]: lifecycle.replace(call(), `    name: 'lifecycle'\n${call()}`) });
});

test("an entry workflow that no longer starts on a pull request or on a push fails", () => {
    fails({ ".github/workflows/lifecycle.yml": lifecycle.replace("  pull_request:\n", "") }, /^\.github\/workflows\/lifecycle\.yml does not start on `pull_request`: add it under `on:`/m);
    fails({ ".github/workflows/lifecycle.yml": lifecycle.replace("  push:\n    branches: [main]\n", "  pull_request_target:\n") }, /^\.github\/workflows\/lifecycle\.yml does not start on `push`: add it under `on:`/m);
});

test("what a repository adds of its own passes", () => {
    passes({
        "README.md": "# A site\n\nIts own words.\n",
        ".gitignore": "_site/\n.claude/\n",
        "resources.yaml": "version: 1\npublish:\n  site: { built-files: _site }\n",
        "mise.toml": `${miseToml}hugo = "0.160.0"\n\n[tasks.build]\nrun = "npx @11ty/eleventy"\n`,
        ".github/CODEOWNERS": "/www/ @somebody\n",
        ".github/workflows/lifecycle.yml": `${lifecycle.replace("  push:\n", `  schedule: [{ cron: "41 3 * * *" }]\n  workflow_dispatch:\n    inputs:\n      do: { description: What to do }\n  push:\n`)}    with:\n      do: \${{ inputs.do }}\n    secrets:\n      A_SECRET: \${{ secrets.A_SECRET }}\n  another:\n    runs-on: ubuntu-24.04\n    steps: [{ run: "true" }]\n`,
        ".github/workflows/catalog.yml": `name: catalog\non: [pull_request]\njobs:\n  catalog:\n    uses: cocreiamo/platform/.github/workflows/verify.yml@${older} # v9.9.8\n`,
        ".github/own-workflows": "# What only this repository runs.\ncatalog.yml: the catalog is verified against the schema of its standard\n",
        "mise-tasks/check/catalog.ts": "#!/usr/bin/env node\n",
        "mise-tasks/update.ts": "#!/usr/bin/env node\n",
        "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/@11ty/eleventy": { version: "3.1.2" } } }),
        "REUSE.toml": `${made["REUSE.toml"]}\n[[annotations]]\npath = ["fonts/**", "theme/**"]\nprecedence = "override"\nSPDX-FileCopyrightText = ["Somebody", "Somebody else"]\nSPDX-License-Identifier = "OFL-1.1 AND (GPL-2.0-or-later OR MIT)"\n`,
        "LICENSES/OFL-1.1.txt": "…\n",
        "LICENSES/GPL-2.0-or-later.txt": "…\n",
        "LICENSES/MIT.txt": "…\n",
    });
});

const extra = "name: extra\non: [workflow_dispatch]\npermissions: {}\njobs: {}\n";

test("a workflow that only this repository has fails, and the message says the two ways out", () => {
    fails({ ".github/workflows/extra.yml": extra }, /^\.github\/workflows\/extra\.yml is a workflow that only this repository has: move what it does to a command that lifecycle\.yml runs \(`check:<name>`, `build`, `test`\) and take the file away, or declare it in \.github\/own-workflows with the line `extra\.yml: <why this repository needs it>`$/m);
    // Any file, not only a workflow that GitHub would start.
    fails({ ".github/workflows/notes.md": "# Notes\n" }, /^\.github\/workflows\/notes\.md is a workflow that only this repository has/m);
});

test("a workflow that the repository declares with its reason passes", () => {
    passes({ ".github/workflows/extra.yml": extra, ".github/own-workflows": "# Ours.\n\nextra.yml: the catalog is published from here until lifecycle.yml does it\n" });
});

test("a declaration with no reason, of a file that is not there, of a file of every repository, or that names nothing fails", () => {
    fails({ ".github/workflows/extra.yml": extra, ".github/own-workflows": "extra.yml:\n" }, /^\.github\/own-workflows names extra\.yml with no reason: write after the colon why this repository needs it$/m);
    fails({ ".github/own-workflows": "gone.yml: it was needed once\n" }, /^\.github\/own-workflows names gone\.yml, which is not in \.github\/workflows: take the line away$/m);
    fails({ ".github/own-workflows": "scorecard.yml: ours\n" }, /^\.github\/own-workflows names scorecard\.yml, which every repository has: take the line away$/m);
    fails({ ".github/workflows/extra.yml": extra, ".github/own-workflows": "extra.yml\n" }, /^\.github\/own-workflows has the line "extra\.yml", which names no workflow: write `<file>: <why this repository needs it>`$/m);
});

test("a copy of a command that the platform gives fails: it is inherited", () => {
    const says = (where: string, name: string) => new RegExp(`^${where} defines \`${name}\`, which the platform already gives: take it away: it is inherited\\.`, "m");
    fails({ "mise.toml": `${miseToml}\n[tasks."check:licences"]\nrun = "reuse lint"\n` }, says("mise\\.toml, \\[tasks\\.\"check:licences\"\\]", "check:licences"));
    fails({ "mise.toml": `${miseToml}\n[tasks.ci]\nrun = "true"\n` }, says("mise\\.toml, \\[tasks\\.ci\\]", "ci"));
    fails({ "mise.toml": `${miseToml}\n[tasks]\nsetup = "true"\n` }, says("mise\\.toml, \\[tasks\\]", "setup"));
    fails({ "mise-tasks/check/secrets.ts": "#!/usr/bin/env node\n" }, says("mise-tasks/check/secrets\\.ts", "check:secrets"));
});

test("a copy of a command in a file of commands that `includes` names fails too", () => {
    const including = miseToml.replace('  "mise-tasks",\n', '  "mise-tasks",\n  "site/tasks.toml",\n');
    const says = (where: string, name: string) => new RegExp(`^${where} defines \`${name}\`, which the platform already gives`, "m");
    fails({ "mise.toml": including, "site/tasks.toml": `["check:licences"]\nrun = "reuse lint"\n` }, says("site/tasks\\.toml, \\[\"check:licences\"\\]", "check:licences"));
    fails({ "mise.toml": including, "site/tasks.toml": `[ci]\nrun = "true"\n` }, says("site/tasks\\.toml, \\[ci\\]", "ci"));
    passes({ "mise.toml": including, "site/tasks.toml": `["site:build"]\ndescription = "Build the site"\nrun = "true"\n\n["site:build".env]\nsetup = "1"\n` });
});

test("every command of inherited/tasks is one that a repository cannot copy, the new ones too: they are read from the folder", () => {
    for (const name of ["check", "check:shape", "check:tools", "check:workflows", "check-commit-message", "copybara", "measure-pages", "build-cache:connect"]) {
        fails({ "mise.toml": `${miseToml}\n[tasks."${name}"]\nrun = "true"\n` }, new RegExp(`defines \`${name}\`, which the platform already gives`));
    }
});

test("the commands that a project defines pass: build, test, dev, a check of its own, and update where its dependencies are elsewhere", () => {
    passes({ "mise.toml": `${miseToml}\n[tasks.build]\nrun = "true"\n\n[tasks.test]\nrun = "true"\n\n[tasks.dev]\nrun = "true"\n\n[tasks."check:theme"]\nrun = "true"\n\n[tasks.update]\ndir = "theme"\nrun = "npm ci"\n` });
});

test("an install without a lock fails, with the file and the line", () => {
    fails({ "mise.toml": `${miseToml}\n[tasks.build]\nrun = "pip install x"\n` }, /^mise\.toml:18: `pip install` takes whatever version is newest today: /m);
});

test("a mise.toml that locks for other platforms than the platform declares, or names none, fails, and says the line", () => {
    // Until v8 every repository locked for Linux and macOS: a tool that is not built for macOS could not be locked.
    const withLine = (line: string) => ({ "mise.toml": made["mise.toml"]!.replace('lockfile_platforms = ["linux-x64"]\n', line) });
    fails(withLine('lockfile_platforms = ["linux-x64", "macos-arm64"]\n'), /^mise\.toml locks its tools for `lockfile_platforms = \["linux-x64", "macos-arm64"\]`, and the platform declares others: write `lockfile_platforms = \["linux-x64"\]` in `\[settings\]` and run `mise lock`, which takes any other platform out of mise\.lock$/m);
    fails(withLine(""), /^mise\.toml locks its tools for no platform that it names, and the platform declares others: write `lockfile_platforms = \["linux-x64"\]` in `\[settings\]`/m);
    fails(withLine('# lockfile_platforms = ["linux-x64"]\n'), /no platform that it names/);
    passes(withLine('lockfile_platforms   =   ["linux-x64"]\n'));
});

test("REUSE.toml that says nothing, or names a licence whose text is not in LICENSES/, fails", () => {
    fails({ "REUSE.toml": "version = 1\n" }, /^REUSE\.toml gives no file a licence: add an `\[\[annotations\]\]` for `path = "\*\*"`, as in https:\/\/github\.com\/cocreiamo\/template/m);
    fails({ "LICENSES/LicenseRef-Ours.txt": null }, /^REUSE\.toml names the licence LicenseRef-Ours, and LICENSES\/LicenseRef-Ours\.txt is missing: add the text of the licence there/m);
});

test("every loss is said at once, one on each line", () => {
    const { status, output } = check({ "LICENSE": null, ".gitignore": null, "mise.toml": miseToml.replace(include(), include('v9.9.8",')) });
    assert.equal(status, 1, output);
    assert.match(output, /^This repository has lost its shape:$/m);
    assert.match(output, /^LICENSE is missing/m);
    assert.match(output, /^\.gitignore is missing/m);
    assert.match(output, /^The two places that name the platform disagree/m);
});

test("the platform, which holds the shape and follows no release of itself, passes", () => {
    const result = runInTest("node", [task], { cwd: platform, env: { ...process.env, GITHUB_EVENT_PATH: "" } });
    assert.equal(result.status, 0, result.output);
});

test("mise can start the check: its file is executable", () => {
    accessSync(task, constants.X_OK);
});

const claudeLine = /^\.gitignore does not make git ignore \.claude\/, the folder that Claude Code keeps for one person on one machine: add the line `\.claude\/` to \.gitignore$/m;

test("a repository where git does not ignore .claude/ fails, and the message is the line to add", () => {
    fails({ ".gitignore": "node_modules/\n" }, claudeLine);
    // Whether the folder is there today or not: the line is there before the folder is.
    fails({ ".gitignore": "node_modules/\n", ".claude/settings.local.json": "{}\n" }, claudeLine);
});

test("git is asked whether .claude/ is ignored, the words of .gitignore are not read: another pattern that covers it passes, a line that only looks like it does not", () => {
    passes({ ".gitignore": "node_modules/\n/.claude\n", ".claude/settings.local.json": "{}\n" });
    passes({ ".gitignore": "node_modules/\n.*/\n!.github/\n" });
    fails({ ".gitignore": "node_modules/\n# .claude/\n" }, claudeLine);
    fails({ ".gitignore": "node_modules/\n.claude/\n!.claude/\n" }, claudeLine);
    fails({ ".gitignore": "node_modules/\ndocs/.claude/\n" }, claudeLine);
});

test("what the person's own git ignores on that machine does not count: the line is in the repository", () => {
    const home = mkdtempSync(join(tmpdir(), "check-shape-home-"));
    mkdirSync(join(home, ".config/git"), { recursive: true });
    writeFileSync(join(home, ".config/git/ignore"), ".claude/\n");
    writeFileSync(join(home, ".gitconfig"), `[core]\n\texcludesFile = ${join(home, ".config/git/ignore")}\n`);
    const before = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
    process.env.HOME = home;
    process.env.XDG_CONFIG_HOME = join(home, ".config");
    try {
        fails({ ".gitignore": "node_modules/\n" }, claudeLine);
    } finally {
        for (const [name, value] of Object.entries(before)) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
        rmSync(home, { recursive: true });
    }
});

test("a file under .claude/ that git tracks fails although the folder is ignored, and the message names the file and the command that lets it go", () => {
    fails(
        { ".claude/settings.json": "{}\n", ".claude/skills/one/SKILL.md": "# One\n" },
        /^\.claude\/settings\.json \(and 1 more\) is tracked by git, and \.claude\/ is the folder that Claude Code keeps for one person on one machine: run `git rm -r --cached \.claude`, which keeps the files here and takes them out of the repository$/m,
        { added: [".claude/settings.json", ".claude/skills/one/SKILL.md"] },
    );
    const { output } = check({ ".claude/settings.json": "{}\n" }, { added: [".claude/settings.json"] });
    assert.doesNotMatch(output, claudeLine);
});

test("the platform itself is asked the same of .claude/", () => {
    const folder = mkdtempSync(join(tmpdir(), "check-shape-"));
    runInTest("git", ["init", "--quiet"], { cwd: folder });
    assert.match(lostEverywhere(folder).join("\n"), claudeLine);
    writeFileSync(join(folder, ".gitignore"), ".claude/\n");
    assert.doesNotMatch(lostEverywhere(folder).join("\n"), /\.claude/);
    rmSync(folder, { recursive: true });
});
