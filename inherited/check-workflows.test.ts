// An action or a workflow of others is named by a commit: a tag or a branch can be moved to other code tomorrow.
// The platform alone is named by the tag of a release, which nobody can move (shape.ts says why, at `Place`).
// No rule of ours says the first. zizmor does, as check:workflows runs it, and hermetic.ts leaves it to zizmor: one
// guard for one promise. A guard that nobody saw refuse proves nothing, so this runs the real check, with the real
// zizmor that mise.lock names, on a workflow of each kind, and sees it refuse (zizmor 1.33.1, 2026-12-24). When a
// release of zizmor stops refusing one of these, this test says so on the pull request that brings the release.
//
// zizmor is told which owner may be named by a tag in ../zizmor.yml, and check:workflows gives it that file by name.
// Its documentation, read 2026-12-24 for 1.33.1:
//   "`ref-pin`: any `uses:` clauses that match the associated pattern must be pinned either symbolic or SHA reference."
//   "If a repository does not match any rules, then an implicit `"*": hash-pin` rule is applied."
//   https://docs.zizmor.sh/audits/#unpinned-uses-configuration
//   "when a global configuration file is used no other configuration files are discovered or loaded"
//   https://docs.zizmor.sh/configuration/
// "Symbolic" is a tag or a branch: zizmor cannot tell them apart. check:shape refuses the platform at a branch.
//
// The workflows are text here, not files of this repository: check:workflows would read them among our own.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const task = join(import.meta.dirname, "tasks/check/workflows.ts");
const commit = "3d3c42e5aac5ba805825da76410c181273ba90b1";
const entry = ".github/workflows/lifecycle.yml";

/** A workflow with one job of steps and one job that calls a workflow, each naming what it uses as given. */
const workflow = ({ action = `actions/checkout@${commit} # v7.0.1`, called = "cocreiamo/platform/.github/workflows/verify.yml@v9.9.9" } = {}) => `name: lifecycle
on: [pull_request]
permissions: {}
jobs:
  one:
    runs-on: ubuntu-24.04
    permissions:
      contents: read
    steps:
      - uses: ${action}
        with:
          persist-credentials: false
  two:
    permissions:
      contents: read
    uses: ${called}
`;
const USES_AN_ACTION = 10;
const CALLS_A_WORKFLOW = 16;

// A job of GitHub asks every program for colours (FORCE_COLOR), and the lines are matched as text here.
const NO_COLOUR = { NO_COLOR: "1", FORCE_COLOR: "0", CLICOLOR_FORCE: "0" };

/** Runs check:workflows in a new repository that tracks these files. */
function check(files: Record<string, string>, environment: Record<string, string> = {}): { status: number; output: string } {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "check-workflows-")));
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(folder, path)), { recursive: true });
        writeFileSync(join(folder, path), text);
    }
    // The check asks git which workflows are of the repository.
    spawnSync("git", ["init", "--quiet"], { cwd: folder });
    spawnSync("git", ["add", "."], { cwd: folder });
    const result = spawnSync("node", [task], { cwd: folder, encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "", ...NO_COLOUR, ...environment } });
    rmSync(folder, { recursive: true });
    return { status: result.status ?? 1, output: result.stdout + result.stderr };
}

/** The check fails, and zizmor names its rule and the line. */
function refuses(files: Record<string, string>, path: string, line: number): void {
    const { status, output } = check(files);
    assert.equal(status, 1, output);
    assert.match(output, /^error\[unpinned-uses\]/m, output);
    assert.ok(output.includes(`--> ${path}:${line}:`), output);
    assert.match(output, /zizmor --offline ended with \d+/, output);
}

test("a workflow that names every action by a commit, and the platform by the tag of a release, passes", () => {
    // Without this one, a failure below could be for anything else in the workflow.
    const { status, output } = check({ [entry]: workflow() });
    assert.equal(status, 0, output);
});

test("the platform named by a commit passes too: a commit is the stronger name, and check:shape says where a tag is asked", () => {
    const { status, output } = check({ [entry]: workflow({ called: `cocreiamo/platform/.github/workflows/verify.yml@${commit} # v9.9.9` }) });
    assert.equal(status, 0, output);
});

test("an action of GitHub named by a tag is refused: no owner is trusted to keep a tag still", () => {
    refuses({ [entry]: workflow({ action: "actions/checkout@v7" }) }, entry, USES_AN_ACTION);
    refuses({ [entry]: workflow({ action: "actions/checkout@v7.0.1" }) }, entry, USES_AN_ACTION);
});

test("an action of others named by a tag or by a branch is refused", () => {
    refuses({ [entry]: workflow({ action: "cf-contrib/cloudflare-sts@v0.23.2" }) }, entry, USES_AN_ACTION);
    refuses({ [entry]: workflow({ action: "cf-contrib/cloudflare-sts@main" }) }, entry, USES_AN_ACTION);
});

test("a called workflow of others named by a tag or by a branch is refused, one of another repository of ours too", () => {
    for (const called of ["somebody/workflows/.github/workflows/verify.yml@v9.9.9", "somebody/workflows/.github/workflows/verify.yml@main", "cocreiamo/another/.github/workflows/verify.yml@v9.9.9", "cocreiamo/platform-of-somebody/.github/workflows/verify.yml@v9.9.9"]) {
        refuses({ [entry]: workflow({ called }) }, entry, CALLS_A_WORKFLOW);
    }
});

// What a repository could write to make zizmor look away: its documentation reads these two files by itself.
const LOOSER = [
    "rules:\n  unpinned-uses:\n    disable: true\n",
    'rules:\n  unpinned-uses:\n    config:\n      policies:\n        "*": any\n',
    `rules:\n  unpinned-uses:\n    ignore:\n      - lifecycle.yml\n`,
];

test("a repository cannot loosen the check with a configuration of zizmor of its own", () => {
    for (const path of [".github/zizmor.yml", "zizmor.yml", ".github/zizmor.yaml", "zizmor.yaml"]) {
        refuses({ [entry]: workflow({ action: "actions/checkout@v7" }), [path]: LOOSER[0]! }, entry, USES_AN_ACTION);
    }
    for (const looser of LOOSER) {
        refuses({ [entry]: workflow({ action: "actions/checkout@v7" }), ".github/zizmor.yml": looser }, entry, USES_AN_ACTION);
        refuses({ [entry]: workflow({ called: "somebody/workflows/.github/workflows/verify.yml@v9.9.9" }), ".github/zizmor.yml": looser }, entry, CALLS_A_WORKFLOW);
    }
});

test("nor with a configuration that it names in the environment", () => {
    const { status, output } = check({ [entry]: workflow({ action: "actions/checkout@v7" }), "looser.yml": LOOSER[0]! }, { ZIZMOR_CONFIG: "looser.yml" });
    assert.equal(status, 1, output);
    assert.match(output, /^error\[unpinned-uses\]/m, output);
});

test("the configuration that the check gives zizmor lets the platform alone be named by a tag, and says nothing else", () => {
    // One line more here is one rule less for every repository.
    const said = readFileSync(join(import.meta.dirname, "zizmor.yml"), "utf8").split("\n").filter((line) => line.trim() !== "" && !line.startsWith("#"));
    assert.deepEqual(said, ["rules:", "  unpinned-uses:", "    config:", "      policies:", '        "cocreiamo/platform/*": ref-pin']);
});

test("an action named by a tag inside an action of the repository is refused as well", () => {
    const action = `name: Build\ndescription: Builds.\nruns:\n  using: composite\n  steps:\n    - uses: actions/setup-node@v6\n`;
    refuses({ [entry]: workflow(), "build/action.yml": action }, "build/action.yml", 6);
});
