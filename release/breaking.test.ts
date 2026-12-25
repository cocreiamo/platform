import assert from "node:assert/strict";
import { test } from "node:test";
import { majorOpenedBy, notCarried } from "./breaking.ts";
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
    assert.equal(notCarried("v9.0.0", NAMED, FIXTURES), undefined);
});

test("a release that breaks nothing is not asked for a migration", () => {
    assert.equal(notCarried("v9.1.0", {}, {}), undefined);
    assert.equal(notCarried("v9.0.1", {}, {}), undefined);
});

test("a breaking release with no line in the migration is refused, and the message gives the line to write", () => {
    const line = '`breakingReleases` of migrate/migration.ts has no line for 9: write `9: "<what the command does for this release, or why nothing>",`';
    assert.equal(notCarried("v9.0.0", {}, FIXTURES), `v9.0.0 is a breaking release, and the migration does not carry it. ${line}`);
    // A line that says nothing is no line.
    assert.ok(notCarried("v9.0.0", { 9: " " }, FIXTURES)?.includes(line));
    // The line of another release does not count.
    assert.ok(notCarried("v10.0.0", NAMED, { v9: {} })?.includes("has no line for 10"));
});

test("a breaking release with no repository of the release before is refused, and the message names it", () => {
    const fixture = "`repositories` of migrate/fixtures.ts has no `v8`: add a repository as v8 left it, which the tests of the migration then move";
    assert.equal(notCarried("v9.0.0", NAMED, { v7: {} }), `v9.0.0 is a breaking release, and the migration does not carry it. ${fixture}`);
    const both = notCarried("v9.0.0-rc.1", {}, {});
    assert.ok(both?.includes("has no line for 9") && both.includes("has no `v8`"), both);
});

const majors = Object.keys(breakingReleases).map(Number);
const last = Math.max(...majors);

test("the migration of today carries the last breaking release that it names, and not yet the next", () => {
    assert.ok(majors.length > 0, "`breakingReleases` of migrate/migration.ts names no release");
    assert.equal(notCarried(`v${last}.0.0`, breakingReleases, repositories), undefined);
    assert.match(notCarried(`v${last + 1}.0.0`, breakingReleases, repositories) ?? "", new RegExp(`has no line for ${last + 1}`));
});
