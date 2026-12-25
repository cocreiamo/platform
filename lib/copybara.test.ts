import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// The release of Copybara is pinned in copybara.ts, by a version and the checksum of its file: Renovate moves the
// first, a person writes the second.
const FILE = "lib/copybara.ts";
const source = readFileSync(join(import.meta.dirname, "copybara.ts"), "utf8");
type Rule = { matchFileNames?: string[]; automerge?: boolean };
const renovate = JSON.parse(readFileSync(join(import.meta.dirname, "../renovate.json"), "utf8")) as { packageRules: Rule[]; customManagers: { managerFilePatterns: string[]; matchStrings: string[] }[] };

/** What the custom managers of Renovate that read this file find in it: every match of every pattern, as Renovate reads them. */
function found(): Record<string, string>[] {
    const managers = renovate.customManagers.filter((each) => each.managerFilePatterns.some((pattern) => new RegExp(pattern.slice(1, -1)).test(FILE)));
    assert.equal(managers.length, 1, `renovate.json has not one custom manager for ${FILE}`);
    return managers[0]!.matchStrings.flatMap((pattern) => [...source.matchAll(new RegExp(pattern, "g"))].map((match) => ({ ...match.groups })));
}

test("Renovate finds the pin of Copybara, with where its releases are", () => {
    const version = /^const VERSION = "([^"]+)";$/m.exec(source)?.[1];
    assert.ok(version, "copybara.ts names no version");
    // A release of Copybara is named by its day, `v20261214`: `loose` compares the days as numbers.
    assert.deepEqual(found(), [{ datasource: "github-releases", depName: "google/copybara", versioning: "loose", currentValue: version }]);
    // The same release is the one that is fetched.
    assert.match(source, /https:\/\/github\.com\/google\/copybara\/releases\/download\/\$\{VERSION\}\//);
});

test("every version and every checksum in copybara.ts is the one that Renovate finds", () => {
    // A second download, or a version written apart from its checksum, would be a pin that nothing moves.
    assert.equal([...source.matchAll(/"v\d[\w.-]*"/g)].length, 1, "a second version");
    assert.equal([...source.matchAll(/\b[0-9a-f]{64}\b/g)].length, 1, "a second checksum");
});

test("an update of Copybara never merges by itself: a person writes the checksum of the new release first", () => {
    const rules = renovate.packageRules.filter((rule) => rule.matchFileNames?.includes(FILE));
    assert.deepEqual(rules.map((rule) => rule.automerge), [false]);
});
