import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { test } from "node:test";

type Rule = {
    matchManagers?: string[];
    matchPackageNames?: string[];
    matchRepositories?: string[];
    minimumReleaseAge?: string | null;
    groupName?: string;
    prPriority?: number;
    skipArtifactsUpdate?: boolean;
    allowedVersions?: string;
};
type Rules = { ignorePaths: string[]; minimumReleaseAge: string; rebaseWhen: string; automerge: boolean; automergeType: string; automergeComment: string; ignoreTests: boolean; packageRules: Rule[]; customManagers: { managerFilePatterns: string[]; matchStrings: string[]; datasourceTemplate: string }[] };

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

// The commands of another repository of ours, as the manager below names them: by owner and repository.
const commandsOfOurs = { matchManagers: ["custom.regex"], matchPackageNames: ["cocreiamo/*"] };

test("a release of another repository of ours that offers commands does not make Renovate write mise.lock either", () => {
    // Renovate asks every manager that reads mise.toml to write its lock, whichever manager found the update
    // (`getManagersForPackageFiles` in its lib/workers/repository/update/branch/get-updated.ts, read 2026-12-24).
    const rule = rules.packageRules.find((rule) => rule.matchManagers !== undefined);
    assert.deepEqual({ matchManagers: rule?.matchManagers, matchPackageNames: rule?.matchPackageNames, skipArtifactsUpdate: rule?.skipArtifactsUpdate }, { ...commandsOfOurs, skipArtifactsUpdate: true });
    // It says nothing else: such a release waits as any dependency does, in a pull request of its own.
    assert.deepEqual(Object.keys(rule!).toSorted(), ["description", "matchManagers", "matchPackageNames", "skipArtifactsUpdate"]);
});

test("no other update skips mise.lock", () => {
    for (const rule of rules.packageRules.filter((rule) => rule.skipArtifactsUpdate !== undefined)) {
        if (rule.matchManagers === undefined) assert.deepEqual(rule.matchPackageNames, platform);
        else assert.deepEqual({ matchManagers: rule.matchManagers, matchPackageNames: rule.matchPackageNames }, commandsOfOurs);
    }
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

test("every update asks the merge queue for itself, in a comment, and is rebased only on a conflict", () => {
    // Renovate 45.36.0 writes the comment once, when the pull request does not conflict and nobody else pushed to it
    // (`checkAutoMerge` in its lib/workers/repository/update/pr/automerge.ts, read 2026-12-24). It never merges.
    assert.deepEqual({ automerge: rules.automerge, automergeType: rules.automergeType }, { automerge: true, automergeType: "pr-comment" });
    // The queue reads a command only at the start of a line, and nothing may follow it but its own options.
    assert.equal(rules.automergeComment, "/trunk merge");
    // Without it Renovate waits for a green check on the pull request, and never asks in the run that opens it
    // (`statusChecksPending` in its lib/workers/repository/update/branch/index.ts): the next run is a week later.
    // The pull request of an author starts no job, and the queue is what verifies.
    assert.equal(rules.ignoreTests, true);
    assert.equal(rules.rebaseWhen, "conflicted");
});

test("no update is sent to the queue by a label", () => {
    // GitHub does not make a label that a repository lacks: an update with such a label waited for a person.
    for (const each of [rules, ...rules.packageRules]) for (const key of ["labels", "addLabels", "automergeLabel"]) assert.equal(key in each, false, key);
});

test("no rule merges an update by itself, or changes how it reaches the queue", () => {
    // ignoreTests would let Renovate merge with no check at all, if a rule asked it to merge.
    for (const rule of rules.packageRules) for (const key of ["automerge", "automergeType", "automergeComment", "ignoreTests", "platformAutomerge"]) assert.equal(key in rule, false, key);
});

test("Lighthouse CI stays below 0.16", () => {
    assert.equal(rules.packageRules.find((rule) => rule.matchPackageNames?.includes("@lhci/cli"))?.allowedVersions, "<0.16.0");
});

const [manager, ...otherManagers] = rules.customManagers;
/** What the manager reads in a line of mise.toml: nothing when it is not a pin that it moves. */
const read = (line: string) => {
    const groups = new RegExp(manager!.matchStrings[0]!).exec(line)?.groups;
    return groups && { ...groups };
};

test("the include of the shared commands is read, with its commit and its version", () => {
    const line = `  "git::https://github.com/cocreiamo/platform.git//inherited/tasks?ref=${"1".repeat(40)}", # v9.9.9`;
    assert.equal(otherManagers.length, 0);
    assert.equal(manager!.datasourceTemplate, "github-tags");
    assert.ok(new RegExp(manager!.managerFilePatterns[0]!.slice(1, -1)).test("mise.toml"));
    assert.deepEqual(read(line), { depName: "cocreiamo/platform", currentDigest: "1".repeat(40), currentValue: "v9.9.9" });
});

test("the include of the commands of another repository of ours is read the same way, whatever its folder", () => {
    for (const [repository, folder] of [["compliance", "mise-tasks"], ["any-other", "a/folder/of-commands"], ["with.a-dot", "tasks"]]) {
        // The last line of a list may have no comma.
        for (const comma of [",", ""]) {
            const line = `  "git::https://github.com/cocreiamo/${repository}.git//${folder}?ref=${"2".repeat(40)}"${comma} # v1.2.3`;
            assert.deepEqual(read(line), { depName: `cocreiamo/${repository}`, currentDigest: "2".repeat(40), currentValue: "v1.2.3" }, line);
        }
    }
});

test("each include of a mise.toml is read by itself", () => {
    const miseToml = `[task_config]\nincludes = [\n  "mise-tasks",\n  "git::https://github.com/cocreiamo/platform.git//inherited/tasks?ref=${"1".repeat(40)}", # v9.9.9\n  "git::https://github.com/cocreiamo/compliance.git//mise-tasks?ref=${"2".repeat(40)}", # v1.2.3\n]\n`;
    // Renovate looks for every match of the string in the file.
    const found = [...miseToml.matchAll(new RegExp(manager!.matchStrings[0]!, "g"))].map((match) => `${match.groups!.depName} ${match.groups!.currentDigest![0]} ${match.groups!.currentValue}`);
    assert.deepEqual(found, ["cocreiamo/platform 1 v9.9.9", "cocreiamo/compliance 2 v1.2.3"]);
});

test("an include that Renovate could not move well is not read", () => {
    const commit = "3".repeat(40);
    for (const line of [
        // No release after the commit: a commit alone says nothing about what is newer.
        `  "git::https://github.com/cocreiamo/compliance.git//mise-tasks?ref=${commit}",`,
        // A branch or a tag in place of the commit: check:shape refuses it for the platform, and it is no pin.
        `  "git::https://github.com/cocreiamo/compliance.git//mise-tasks?ref=main", # v1.2.3`,
        // A repository that is not ours.
        `  "git::https://github.com/somebody/commands.git//mise-tasks?ref=${commit}", # v1.2.3`,
        `  "git::https://github.com/cocreiamo/compliance.git.example.com/x.git//mise-tasks?ref=${commit}", # v1.2.3`,
        // The address in a comment or in a sentence, not as an include.
        `# see github.com/cocreiamo/compliance.git//mise-tasks?ref=${commit}", # v1.2.3`,
    ]) assert.equal(read(line), undefined, line);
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
