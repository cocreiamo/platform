// For the tests of the migration: repositories as they were on the releases that are still supported, each a list of
// files with their text. They are text here, not folders, so that no tool reads a mise.toml or a workflow among them.

import { NODE } from "./migration.ts";

/** A repository before it is moved: each file with its text. */
export type Files = Record<string, string>;

const V2 = "0830b9056ac93f34936b557d7e8e5d5f80bafb70";
const V4 = "d34d3000622c1dc737cbbd99138445bd6d1c6c91";
const V5 = "6fd8c97eb158ee266752ec7ec95c2d4f215ed684";
const V6 = "0ec9e0493db710173e7dce8097f1dd496459ab52";
const V7 = "8b18f96e18f07f8745dd95c2a3ef0bed39e1cc9d";
const V8 = "204526a8558a6a72342e9a9406384df31d59c65d";

const START = `# What is not here is inherited: https://github.com/cocreiamo/platform/blob/main/inherited/README.md
min_version = "2026.12.5"
`;
const toolsInclude = (commit: string, version: string) => `include = [
  "git::https://github.com/cocreiamo/platform.git//inherited/mise.toml?ref=${commit}", # ${version}
]
`;
const settingsAndCommands = (commit: string, version: string) => `
[settings]
experimental = true
lockfile = true
lockfile_platforms = ["linux-x64", "macos-arm64"]

[task_config]
includes = [
  "mise-tasks",
  "git::https://github.com/cocreiamo/platform.git//inherited/tasks?ref=${commit}", # ${version}
]
`;
const LICENCES_WITH_UVX = `
[tasks."check:licences"]
description = "Every file has a licence, as the REUSE specification asks"
run = "uvx reuse@6.3.0 lint"
`;

/** The workflow that every repository has, shortened to what the migration reads. */
export const lifecycle = (commit: string, version: string) => `name: lifecycle
on:
  pull_request:
  push: { branches: [main], tags: ["v*"] }
permissions: {}
jobs:
  lifecycle:
    permissions: { contents: write, id-token: write }
    uses: cocreiamo/platform/.github/workflows/lifecycle.yml@${commit} # ${version}
`;

/** What cocreiamo/template gave until v4: the tools of the platform in the lock of the repository. */
const fromTemplate = (commit: string, version: string): Files => ({
    "mise.toml": `${START}${toolsInclude(commit, version)}${settingsAndCommands(commit, version)}${LICENCES_WITH_UVX}
[tools]
uv = "0.13.15"
`,
    "mise.lock": "the tools of the platform and of the repository\n",
    ".mise/locks/npm-lhci-cli/0.15.1/package.json": "{}\n",
    ".github/workflows/lifecycle.yml": lifecycle(commit, version),
    ".github/workflows/scorecard.yml": "name: the scorecard of an older release\n",
    "SECURITY.md": "The text of an older release.\n",
    "mise-tasks/.gitkeep": "",
    "README.md": "# A project\n",
});

const without = (files: Files, gone: string): Files => Object.fromEntries(Object.entries(files).filter(([path]) => path !== gone));

/** What this command left of a repository that it moved to v6 or to v7: locked for Linux and macOS still, until v8. */
const movedTo = (commit: string, version: string): Files => ({
    ...without(fromTemplate(commit, version), ".mise/locks/npm-lhci-cli/0.15.1/package.json"),
    "mise.toml": `${START}${settingsAndCommands(commit, version)}
[tools]
# The inherited commands run on it.
node = "${NODE}"
`,
    "mise.lock": "the tools of the repository\n",
});

/** What this command left of a repository that it moved to v8: locked for Linux alone, the platform still named by a commit. */
const movedToV8: Files = {
    ...movedTo(V8, "v8.2.1"),
    "mise.toml": movedTo(V8, "v8.2.1")["mise.toml"]!.replace('lockfile_platforms = ["linux-x64", "macos-arm64"]', 'lockfile_platforms = ["linux-x64"]'),
};

/** What this command left of a repository that it moved to v9: the platform named by the tag of its release, in its two places. */
const movedToV9: Files = {
    ...movedToV8,
    "mise.toml": movedToV8["mise.toml"]!.replace(`?ref=${V8}", # v8.2.1`, '?ref=v9.5.0",'),
    ".github/workflows/lifecycle.yml": movedToV8[".github/workflows/lifecycle.yml"]!.replace(`@${V8} # v8.2.1`, "@v9.5.0"),
};

/** A workflow of the repository's own that calls another workflow of the platform, at what is given after the `@`. */
const calling = (file: string, at: string) => `name: ${file}\non: { workflow_dispatch: }\npermissions: {}\njobs:\n  ${file}:\n    uses: cocreiamo/platform/.github/workflows/${file}.yml@${at}\n`;

export const repositories: Record<string, Files> = {
    v2: fromTemplate(V2, "v2.0.0"),
    v4: fromTemplate(V4, "v4.0.0"),
    // Moved to v5 already: one include, its own Node, the lock of its own tools. The check of the licences is still its own.
    v5: {
        ...without(fromTemplate(V5, "v5.0.1"), ".mise/locks/npm-lhci-cli/0.15.1/package.json"),
        "mise.toml": `${START}${settingsAndCommands(V5, "v5.0.1")}${LICENCES_WITH_UVX}
[tools]
node = "26.15.0"
uv = "0.13.15"
`,
        "mise.lock": "the tools of the repository\n",
    },
    // Each is the repository that release/breaking.ts asks for before the next breaking release: v6 for v7, v7 for v8,
    // v8 for v9, v9 for v10.
    v6: movedTo(V6, "v6.0.0"),
    v7: movedTo(V7, "v7.1.0"),
    v8: movedToV8,
    v9: movedToV9,
    // Calls other workflows of the platform from workflows of its own: two by a commit with its version, of the release
    // it follows and of an older one, and one by a commit with no version beside it, which somebody chose on purpose.
    "other-workflows-of-the-platform": {
        ...movedToV8,
        ".github/workflows/publish-status.yml": calling("publish-status", `${V8} # v8.2.1`),
        ".github/workflows/share-vitals.yml": calling("share-vitals", `${V7} # v7.1.0`),
        ".github/workflows/restore.yml": calling("restore", `${V2} # the release before the rule`),
        ".github/own-workflows": "publish-status.yml: the status page is published from here\nshare-vitals.yml: who sees the vitals is said here\nrestore.yml: restores a backup with the release that stored it\n",
    },
    // Two workflows of its own: one declared already with its reason, one not.
    "workflows-of-its-own": {
        ...fromTemplate(V4, "v4.0.0"),
        ".github/workflows/catalogs.yml": "name: catalogs\non: { pull_request: }\njobs: {}\n",
        ".github/workflows/pages.yml": "name: pages\non: { push: }\njobs: {}\n",
        ".github/own-workflows": "pages.yml: the pages are published where the standard asks\n",
    },
    // Checks the licences its own way: under another name, with reuse as a tool, and Python and uv only to install it.
    "licences-its-own-way": {
        ...fromTemplate(V4, "v4.0.0"),
        "mise.toml": `${START}${toolsInclude(V4, "v4.0.0")}${settingsAndCommands(V4, "v4.0.0")}
[tools]
node = "26.15.0"
# Python and uv install REUSE.
python = "3.15.3"
uv = "0.13.15"
"pipx:reuse" = "6.3.0"

[env]
UV_PYTHON_PREFERENCE = "only-system"

[tasks.build]
description = "The site in _site/"
run = "npx @11ty/eleventy"

# The licence of every file.
[tasks."check:licenses"]
description = "Every file carries copyright and licence information (REUSE)"
run = "reuse lint --quiet"
`,
        ".mise/locks/pipx-reuse/6.3.0/uv.lock": "every package of reuse\n",
        ".mise/locks/pipx-reuse/6.3.0/pyproject.toml": "[project]\nname = \"reuse-lock\"\n",
    },
    // Names no tool of its own, so it has no [tools] table: the tools of the platform were enough until v5.
    "no-tools-table": {
        ...fromTemplate(V4, "v4.0.0"),
        "mise.toml": `${START}${toolsInclude(V4, "v4.0.0")}${settingsAndCommands(V4, "v4.0.0")}`,
    },
    // Its own files still use uv and Python: a command of mise.toml, a workflow, a script that git tracks.
    "python-of-its-own": {
        ...fromTemplate(V4, "v4.0.0"),
        "mise.toml": `${START}${toolsInclude(V4, "v4.0.0")}${settingsAndCommands(V4, "v4.0.0")}${LICENCES_WITH_UVX}
[tasks.build]
description = "The catalogs, from the tables"
run = "uv run scripts/convert.py"

[tools]
python = "3.15.3"
uv = "0.13.15"
`,
        "scripts/convert.py": "print('converted')\n",
        "pyproject.toml": "[project]\nname = \"catalogs\"\n",
        ".github/workflows/catalogs.yml": "name: catalogs\non: { pull_request: }\njobs: { verify: { runs-on: ubuntu-24.04, steps: [{ run: python3 scripts/verify.py }] } }\n",
    },
};
