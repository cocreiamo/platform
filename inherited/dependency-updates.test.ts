import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { test } from "node:test";

type Rule = {
    matchPackageNames?: string[];
    matchRepositories?: string[];
    minimumReleaseAge?: string | null;
    groupName?: string;
    prPriority?: number;
    skipArtifactsUpdate?: boolean;
    allowedVersions?: string;
};
type Rules = { ignorePaths: string[]; minimumReleaseAge: string; rebaseWhen: string; labels: string[]; packageRules: Rule[]; customManagers: { managerFilePatterns: string[]; matchStrings: string[] }[] };

const rules = JSON.parse(readFileSync(join(import.meta.dirname, "dependency-updates.json"), "utf8")) as Rules;

// The three names Renovate gives a pin of platform: the workflow and the shared commands, the shared tools that a
// repository included until version 5, and the URL.
const platform = ["cocreiamo/platform", "https://github.com/cocreiamo/platform.git", "https://github.com/cocreiamo/platform"];
const ours = ["platform", "template", "skills", "rogita", "anima", "cocreiamo", "iambilotta"].map((name) => `cocreiamo/${name}`);

/** What a release of platform gets in this repository: every rule that matches, the later over the earlier, as Renovate does. */
function forPlatformIn(repository: string): Rule {
    const matching = rules.packageRules.filter((rule) =>
        platform.every((name) => rule.matchPackageNames?.includes(name)) && (rule.matchRepositories === undefined || rule.matchRepositories.includes(repository)));
    return Object.assign({ minimumReleaseAge: rules.minimumReleaseAge }, ...matching) as Rule;
}

test("a release of platform comes in one pull request, before the other updates", () => {
    for (const repository of [...ours, "cocreiamo/any-other"]) {
        const rule = forPlatformIn(repository);
        assert.equal(rule.groupName, "platform", repository);
        assert.equal(rule.prPriority, 10, repository);
    }
});

test("a release of platform does not make Renovate write mise.lock again", () => {
    // The commands are included in mise.toml, so Renovate would run `mise lock` with the name of the repository as if
    // it were a tool; mise refuses, and Renovate then gives up the whole repository. The lock has nothing of the platform.
    for (const repository of [...ours, "cocreiamo/any-other"]) assert.equal(forPlatformIn(repository).skipArtifactsUpdate, true, repository);
});

test("no other update skips mise.lock", () => {
    for (const rule of rules.packageRules.filter((rule) => rule.skipArtifactsUpdate !== undefined))
        assert.deepEqual(rule.matchPackageNames, platform);
    assert.equal((rules as { skipArtifactsUpdate?: boolean }).skipArtifactsUpdate, undefined);
});

test("a release of platform reaches our own repositories at once", () => {
    for (const repository of ours) assert.equal(forPlatformIn(repository).minimumReleaseAge, null, repository);
});

test("a release of platform reaches every other repository after 3 days", () => {
    assert.equal(forPlatformIn("cocreiamo/any-other").minimumReleaseAge, "3 days");
});

test("only our own repositories are named", () => {
    const named = rules.packageRules.flatMap((rule) => rule.matchRepositories ?? []);
    assert.deepEqual(named.toSorted(), ours.toSorted());
});

test("every update goes to the merge queue, and is rebased only on a conflict", () => {
    assert.deepEqual(rules.labels, ["trunk-merge-queue-submit"]);
    assert.equal(rules.rebaseWhen, "conflicted");
});

test("Lighthouse CI stays below 0.16", () => {
    assert.equal(rules.packageRules.find((rule) => rule.matchPackageNames?.includes("@lhci/cli"))?.allowedVersions, "<0.16.0");
});

test("the include of the shared commands is read, with its commit and its version", () => {
    const line = `  "git::https://github.com/cocreiamo/platform.git//inherited/tasks?ref=${"1".repeat(40)}", # v9.9.9`;
    const [manager, ...others] = rules.customManagers;
    assert.equal(others.length, 0);
    assert.ok(new RegExp(manager!.managerFilePatterns[0]!.slice(1, -1)).test("mise.toml"));
    assert.deepEqual({ ...new RegExp(manager!.matchStrings[0]!).exec(line)?.groups }, { depName: "cocreiamo/platform", currentDigest: "1".repeat(40), currentValue: "v9.9.9" });
});

// Renovate skips a file when one of ignorePaths is part of its path, or matches it as a glob of minimatch with dot
// files (`filterIgnoredFiles` in its lib/workers/repository/extract/file-match.ts, read 2026-12-24). Node's glob stands
// for minimatch here: for these patterns the two agree.
const skipped = (file: string) => rules.ignorePaths.some((each) => file.includes(each) || matchesGlob(file, each));

test("the code of WordPress and of its plugins is skipped at the root and in the folder of a project", () => {
    // A project now lives in a folder of the root, such as site/: patterns that started at the root no longer matched
    // there, and Renovate would have proposed updates for code of others.
    for (const root of ["", "site/", "www/"]) {
        for (const file of ["wp-admin/js/package.json", "wp-includes/composer.json", "wp-content/plugins/a-plugin/package.json", "wp-content/themes/twentytwentyfive/package.json", "node_modules/a/package.json", "wp-content/vendor/a/b/composer.json"]) {
            assert.ok(skipped(root + file), root + file);
        }
    }
});

test("the files of the project itself are read, its own theme too", () => {
    for (const file of ["mise.toml", "package.json", "site/package.json", "site/wp-content/composer.json", "site/wp-content/themes/a-theme/package.json", ".github/workflows/lifecycle.yml"]) {
        assert.equal(skipped(file), false, file);
    }
});
