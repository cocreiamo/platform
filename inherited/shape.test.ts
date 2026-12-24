import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { accessSync, constants, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const platform = join(import.meta.dirname, "..");
const task = join(import.meta.dirname, "tasks/check/shape.ts");

const commit = "1".repeat(40);
const older = "2".repeat(40);
const include = (file: string, at = `${commit}", # v9.9.9`) => `  "git::https://github.com/cocreiamo/platform.git//inherited/${file}?ref=${at}`;
const call = (at = `${commit} # v9.9.9`) => `    uses: cocreiamo/platform/.github/workflows/lifecycle.yml@${at}`;
const scorecard = readFileSync(join(platform, ".github/workflows/scorecard.yml"), "utf8");

/** A repository as cocreiamo/template makes it. */
const made: Record<string, string> = {
    "README.md": "# <name>\n",
    "LICENSE": "All rights reserved.\n",
    ".gitignore": "node_modules/\n",
    "REUSE.toml": `version = 1\n\n[[annotations]]\npath = "**"\nprecedence = "aggregate"\nSPDX-FileCopyrightText = "2026 Somebody"\nSPDX-License-Identifier = "LicenseRef-Ours"\n`,
    "LICENSES/LicenseRef-Ours.txt": "All rights reserved.\n",
    "mise.toml": `min_version = "2026.12.5"\ninclude = [\n${include("mise.toml")}\n]\n\n[task_config]\nincludes = [\n  "mise-tasks",\n${include("tasks")}\n]\n`,
    ".github/CODEOWNERS": "# Who owns what governs the repository.\n/.github/CODEOWNERS @cocreiamo/founder\n/.github/workflows/ @cocreiamo/founder\n",
    ".github/workflows/lifecycle.yml": `name: lifecycle\non:\n  pull_request:\n  push:\n    branches: [main]\n\npermissions: {}\n\njobs:\n  lifecycle:\n${call()}\n`,
    "SECURITY.md": "# Security policy\n",
    ".github/workflows/scorecard.yml": scorecard,
};

/** Runs the check in a repository with these files in place of those of `made`; null takes a file away. */
function check(changed: Record<string, string | null> = {}, visibility?: "public" | "private"): { status: number; output: string } {
    const folder = mkdtempSync(join(tmpdir(), "check-shape-"));
    for (const [path, text] of Object.entries({ ...made, ...changed })) {
        if (text === null) continue;
        mkdirSync(dirname(join(folder, path)), { recursive: true });
        writeFileSync(join(folder, path), text);
    }
    // A job knows whether its repository is public from the event that started it; a computer does not.
    const event = join(mkdtempSync(join(tmpdir(), "check-shape-event-")), "event.json");
    if (visibility !== undefined) writeFileSync(event, JSON.stringify({ repository: { private: visibility === "private" } }));
    const result = spawnSync("node", [task], { cwd: folder, encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "", GITHUB_EVENT_PATH: visibility === undefined ? "" : event } });
    rmSync(folder, { recursive: true });
    return { status: result.status ?? 1, output: result.stdout + result.stderr };
}

function passes(changed: Record<string, string | null> = {}, visibility?: "public" | "private"): void {
    const { status, output } = check(changed, visibility);
    assert.equal(status, 0, output);
    assert.equal(output, "");
}

function fails(changed: Record<string, string | null>, says: RegExp, visibility?: "public" | "private"): void {
    const { status, output } = check(changed, visibility);
    assert.equal(status, 1, output);
    assert.match(output, says);
}

const miseToml = made["mise.toml"]!;
const lifecycle = made[".github/workflows/lifecycle.yml"]!;

test("a repository as the template makes it passes, on a computer and in a job, public or private", () => {
    passes();
    passes({}, "private");
    passes({}, "public");
});

for (const path of ["README.md", "LICENSE", ".gitignore", "REUSE.toml", "mise.toml", ".github/CODEOWNERS", ".github/workflows/lifecycle.yml"]) {
    test(`without ${path} it fails, and says which file to bring back`, () => {
        fails({ [path]: null }, new RegExp(`^${path.replaceAll(".", "\\.")} is missing: copy it from https://github\\.com/cocreiamo/template and adapt it$`, "m"));
    });
}

for (const path of ["SECURITY.md", ".github/workflows/scorecard.yml"]) {
    test(`a public repository without ${path} fails; a private one, or one on a computer, passes`, () => {
        fails({ [path]: null }, new RegExp(`^${path.replaceAll(".", "\\.")} is missing, and this repository is public: copy it from https://github\\.com/cocreiamo/template`, "m"), "public");
        passes({ [path]: null }, "private");
        passes({ [path]: null });
    });
}

test("a scorecard.yml that does something else fails; one with other comments passes", () => {
    fails({ ".github/workflows/scorecard.yml": scorecard.replace("publish_results: true", "publish_results: false") }, /^\.github\/workflows\/scorecard\.yml is not the one of the platform: copy \.github\/workflows\/scorecard\.yml of cocreiamo\/platform over it/m);
    passes({ ".github/workflows/scorecard.yml": `# Ours.\n${scorecard.replace(/^# .*\n/m, "")}` });
});

test("mise.toml that does not include the tools or the commands of the platform fails", () => {
    fails({ "mise.toml": miseToml.replace(`${include("mise.toml")}\n`, "") }, /^mise\.toml does not include inherited\/mise\.toml of the platform: add this line to `include`: "git::https:\/\/github\.com\/cocreiamo\/platform\.git\/\/inherited\/mise\.toml\?ref=<commit>", # <version>/m);
    fails({ "mise.toml": miseToml.replace(`${include("tasks")}\n`, "") }, /^mise\.toml does not include inherited\/tasks of the platform: add this line to `includes` of \[task_config\]/m);
});

test("a pin that names a branch or a tag, or has no version beside it, fails", () => {
    fails({ "mise.toml": miseToml.replace(include("tasks"), include("tasks", `main-green",`)) }, /^mise\.toml follows inherited\/tasks at "main-green": write the commit of a release, 40 characters, and its version after it, as in `\?ref=<commit>", # v1\.2\.3`/m);
    fails({ "mise.toml": miseToml.replace(include("mise.toml"), include("mise.toml", `${commit}",`)) }, /^mise\.toml follows inherited\/mise\.toml at "1{40}" with no version: write/m);
    fails({ ".github/workflows/lifecycle.yml": lifecycle.replace(call(), call("v9.9.9")) }, /^\.github\/workflows\/lifecycle\.yml calls the platform at "v9\.9\.9": write the commit of a release, 40 characters, and its version after it, as in `@<commit> # v1\.2\.3`/m);
});

test("a pin that falls behind the other two fails, and says where each is", () => {
    const says = (tools: string, commands: string, workflow: string) => new RegExp(
        `^The three pins of the platform disagree: write the same commit and version in all of them\\.\\n` +
        `  mise\\.toml, inherited/mise\\.toml: ${tools}\\n  mise\\.toml, inherited/tasks: ${commands}\\n  \\.github/workflows/lifecycle\\.yml: ${workflow}$`, "m");
    fails({ "mise.toml": miseToml.replace(include("tasks"), include("tasks", `${older}", # v9.9.8`)) }, says(`${commit} # v9\\.9\\.9`, `${older} # v9\\.9\\.8`, `${commit} # v9\\.9\\.9`));
    fails({ ".github/workflows/lifecycle.yml": lifecycle.replace(call(), call(`${older} # v9.9.8`)) }, says(`${commit} # v9\\.9\\.9`, `${commit} # v9\\.9\\.9`, `${older} # v9\\.9\\.8`));
    // The same commit under another version is a comment that nobody updated.
    fails({ "mise.toml": miseToml.replace(include("mise.toml"), include("mise.toml", `${commit}", # v9.9.8`)) }, says(`${commit} # v9\\.9\\.8`, `${commit} # v9\\.9\\.9`, `${commit} # v9\\.9\\.9`));
});

test("three pins that agree on a release that is not the newest pass", () => {
    passes({
        "mise.toml": miseToml.replaceAll(`${commit}", # v9.9.9`, `${older}", # v9.9.8`),
        ".github/workflows/lifecycle.yml": lifecycle.replace(call(), call(`${older} # v9.9.8`)),
    });
});

test("an entry workflow that does not call lifecycle.yml of the platform fails", () => {
    fails({ ".github/workflows/lifecycle.yml": lifecycle.replace(call(), "    uses: cocreiamo/platform/.github/workflows/verify.yml@" + commit + " # v9.9.9") }, /^\.github\/workflows\/lifecycle\.yml does not call the platform: give its job `uses: cocreiamo\/platform\/\.github\/workflows\/lifecycle\.yml@<commit> # <version>`/m);
    fails({ ".github/workflows/lifecycle.yml": lifecycle.replace(call(), `#${call()}\n    runs-on: ubuntu-24.04`) }, /^\.github\/workflows\/lifecycle\.yml does not call the platform/m);
});

test("lifecycle.yml of the platform called twice fails: a repository has one entry workflow", () => {
    fails({ ".github/workflows/lifecycle.yml": `${lifecycle}  again:\n${call()}\n` }, /^\.github\/workflows\/lifecycle\.yml calls lifecycle\.yml of the platform 2 times: keep one job that calls it/m);
    fails({ ".github/workflows/nightly.yml": lifecycle }, /^\.github\/workflows\/nightly\.yml calls lifecycle\.yml of the platform too: \.github\/workflows\/lifecycle\.yml is the one entry workflow, move what it starts there/m);
});

test("an entry workflow that no longer starts on a pull request or on a push fails", () => {
    fails({ ".github/workflows/lifecycle.yml": lifecycle.replace("  pull_request:\n", "") }, /^\.github\/workflows\/lifecycle\.yml does not start on `pull_request`: add it under `on:`/m);
    fails({ ".github/workflows/lifecycle.yml": lifecycle.replace("  push:\n    branches: [main]\n", "  pull_request_target:\n") }, /^\.github\/workflows\/lifecycle\.yml does not start on `push`: add it under `on:`/m);
});

test("what a repository adds of its own passes", () => {
    passes({
        "README.md": "# A site\n\nIts own words.\n",
        ".gitignore": "_site/\n",
        "resources.yaml": "version: 1\npublish:\n  site: { built-files: _site }\n",
        "mise.toml": `${miseToml}\n[tools]\nnode = "26.15.0"\n\n[tasks.build]\nrun = "npx @11ty/eleventy"\n`,
        ".github/CODEOWNERS": "/.github/CODEOWNERS @somebody\n/.github/workflows/ @somebody @cocreiamo/founder\n/www/ @somebody-else\n",
        ".github/workflows/lifecycle.yml": `${lifecycle.replace("  push:\n", `  schedule: [{ cron: "41 3 * * *" }]\n  workflow_dispatch:\n    inputs:\n      do: { description: What to do }\n  push:\n`)}    with:\n      do: \${{ inputs.do }}\n    secrets:\n      A_SECRET: \${{ secrets.A_SECRET }}\n  another:\n    runs-on: ubuntu-24.04\n    steps: [{ run: "true" }]\n`,
        ".github/workflows/catalog.yml": `name: catalog\non: [pull_request]\njobs:\n  catalog:\n    uses: cocreiamo/platform/.github/workflows/verify.yml@${older} # v9.9.8\n`,
        "REUSE.toml": `${made["REUSE.toml"]}\n[[annotations]]\npath = ["fonts/**", "theme/**"]\nprecedence = "override"\nSPDX-FileCopyrightText = ["Somebody", "Somebody else"]\nSPDX-License-Identifier = "OFL-1.1 AND (GPL-2.0-or-later OR MIT)"\n`,
        "LICENSES/OFL-1.1.txt": "…\n",
        "LICENSES/GPL-2.0-or-later.txt": "…\n",
        "LICENSES/MIT.txt": "…\n",
    }, "public");
});

test("CODEOWNERS that gives no owner to itself or to the workflows fails", () => {
    fails({ ".github/CODEOWNERS": "/.github/CODEOWNERS @somebody\n# /.github/workflows/ @somebody\n" }, /^\.github\/CODEOWNERS gives \/\.github\/workflows\/ no owner: add the line `\/\.github\/workflows\/ @<owner>`/m);
    fails({ ".github/CODEOWNERS": "/.github/CODEOWNERS\n/.github/workflows/ @somebody\n" }, /^\.github\/CODEOWNERS gives \/\.github\/CODEOWNERS no owner: add the line `\/\.github\/CODEOWNERS @<owner>`/m);
});

test("REUSE.toml that says nothing, or names a licence whose text is not in LICENSES/, fails", () => {
    fails({ "REUSE.toml": "version = 1\n" }, /^REUSE\.toml gives no file a licence: add an `\[\[annotations\]\]` for `path = "\*\*"`, as in https:\/\/github\.com\/cocreiamo\/template/m);
    fails({ "LICENSES/LicenseRef-Ours.txt": null }, /^REUSE\.toml names the licence LicenseRef-Ours, and LICENSES\/LicenseRef-Ours\.txt is missing: add the text of the licence there/m);
});

test("every loss is said at once, one on each line", () => {
    const { status, output } = check({ "LICENSE": null, ".github/CODEOWNERS": null, "mise.toml": miseToml.replace(include("tasks"), include("tasks", `${older}", # v9.9.8`)) });
    assert.equal(status, 1, output);
    assert.match(output, /^This repository has lost its shape:$/m);
    assert.match(output, /^LICENSE is missing/m);
    assert.match(output, /^\.github\/CODEOWNERS is missing/m);
    assert.match(output, /^The three pins of the platform disagree/m);
});

test("the platform, which holds the shape and follows no release of itself, passes", () => {
    const result = spawnSync("node", [task], { cwd: platform, encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "", GITHUB_EVENT_PATH: "" } });
    assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("mise can start the check: its file is executable", () => {
    accessSync(task, constants.X_OK);
});
