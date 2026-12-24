import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { majorOpenedBy, notMigrated } from "./breaking.ts";
import { repositories } from "../migrate/fixtures.ts";
import { breakingReleases } from "../migrate/migration.ts";

const NAMED = { 9: "step 11: something moves" };
const FIXTURES = { v8: {} };

test("only the first release of a major opens it, a pre-release of it too", () => {
    assert.equal(majorOpenedBy("v9.0.0"), 9);
    assert.equal(majorOpenedBy("v9.0.0-rc.1"), 9);
    assert.equal(majorOpenedBy("v10.0.0"), 10);
    for (const tag of ["v9.0.1", "v9.1.0", "v8.12.3", "main", "9.0.0", "v0.0.0-dry-run", "v0.0.0"]) assert.equal(majorOpenedBy(tag), undefined, tag);
});

test("a breaking release that the migration names, with the repository of the release before, may go out", () => {
    assert.equal(notMigrated("v9.0.0", NAMED, FIXTURES), undefined);
});

test("a release that breaks nothing is not asked for a migration", () => {
    assert.equal(notMigrated("v9.1.0", {}, {}), undefined);
    assert.equal(notMigrated("v9.0.1", {}, {}), undefined);
});

test("a breaking release with no line in the migration is refused, and the message gives the line to write", () => {
    const line = '`breakingReleases` of migrate/migration.ts has no line for 9: write `9: "<what the command does for this release, or why nothing>",`';
    assert.equal(notMigrated("v9.0.0", {}, FIXTURES), `v9.0.0 is a breaking release, and the migration does not carry it. ${line}. The tag stays and gets no release: release v9.0.1 with what is missing.`);
    // A line that says nothing is no line.
    assert.ok(notMigrated("v9.0.0", { 9: " " }, FIXTURES)?.includes(line));
    // The line of another release does not count.
    assert.ok(notMigrated("v10.0.0", NAMED, { v9: {} })?.includes("has no line for 10"));
});

test("a breaking release with no repository of the release before is refused, and the message names it", () => {
    const fixture = "`repositories` of migrate/fixtures.ts has no `v8`: add a repository as v8 left it, which the tests of the migration then move";
    assert.equal(notMigrated("v9.0.0", NAMED, { v7: {} }), `v9.0.0 is a breaking release, and the migration does not carry it. ${fixture}. The tag stays and gets no release: release v9.0.1 with what is missing.`);
    const both = notMigrated("v9.0.0-rc.1", {}, {});
    assert.ok(both?.includes("has no line for 9") && both.includes("has no `v8`"), both);
});

const majors = Object.keys(breakingReleases).map(Number);
const last = Math.max(...majors);

test("the migration of today carries the last breaking release that it names, and not yet the next", () => {
    assert.ok(majors.length > 0, "`breakingReleases` of migrate/migration.ts names no release");
    assert.equal(notMigrated(`v${last}.0.0`, breakingReleases, repositories), undefined);
    assert.match(notMigrated(`v${last + 1}.0.0`, breakingReleases, repositories) ?? "", new RegExp(`has no line for ${last + 1}`));
});

test("the command that prepares a release of the platform stops at such a tag, before it writes anything", () => {
    const out = join(mkdtempSync(join(tmpdir(), "release-")), "out");
    const prepare = (ofThePlatform: string) => spawnSync(process.execPath, [join(import.meta.dirname, "prepare.ts")], {
        encoding: "utf8",
        env: { ...process.env, GITHUB_ACTIONS: "", DRY_RUN: "false", OF_THE_PLATFORM: ofThePlatform, REPOSITORY: "cocreiamo/platform", TAG: `v${last + 1}.0.0`, PROJECT: join(out, "no-project"), OUT: out },
    });
    const refused = prepare("true");
    assert.equal(refused.status, 1, refused.stderr);
    assert.match(refused.stderr, new RegExp(`^v${last + 1}\\.0\\.0 is a breaking release, and the migration does not carry it\\.`));
    assert.equal(existsSync(out), false);
    // A project is not asked: its release goes on, here as far as the folder it writes in.
    const project = prepare("false");
    assert.doesNotMatch(project.stderr, /breaking release/);
    assert.equal(existsSync(out), true);
});

test("release.yml says that the project is the platform when the platform releases itself, and to prepare only", () => {
    const workflow = parse(readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8")) as { jobs: { release: { steps: { id?: string; with?: Record<string, string> }[] } } };
    const given = workflow.jobs.release.steps.filter((step) => step.with?.["of-the-platform"] !== undefined);
    assert.deepEqual(given.map((step) => [step.id, step.with?.["of-the-platform"]]), [["prepare", "${{ job.workflow_repository == github.repository }}"]]);
    const action = parse(readFileSync(new URL("action.yml", import.meta.url), "utf8")) as { inputs: Record<string, { default: string }>; runs: { steps: { id?: string; env?: Record<string, string> }[] } };
    assert.equal(action.inputs["of-the-platform"]!.default, "false");
    assert.equal(action.runs.steps.find((step) => step.id === "release")!.env!.OF_THE_PLATFORM, "${{ inputs.of-the-platform }}");
});
