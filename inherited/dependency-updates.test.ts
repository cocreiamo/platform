import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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
type Rules = { minimumReleaseAge: string; rebaseWhen: string; labels: string[]; packageRules: Rule[] };

const rules = JSON.parse(readFileSync(join(import.meta.dirname, "dependency-updates.json"), "utf8")) as Rules;

// The three names Renovate gives a pin of platform: the workflow and the shared commands, the shared tools, and the URL.
const platform = ["cocreiamo/platform", "https://github.com/cocreiamo/platform.git", "https://github.com/cocreiamo/platform"];
const ours = ["platform", "template", "skills", "rogita", "anima", "cocreiamo-www", "iambilotta-www"].map((name) => `cocreiamo/${name}`);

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
    // Renovate would run `mise lock` with the name of the repository as if it were a tool; mise refuses, and
    // Renovate then gives up the whole repository.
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
