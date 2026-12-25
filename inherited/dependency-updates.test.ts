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
    pinDigests?: boolean;
    allowedVersions?: string;
    matchFileNames?: string[];
    enabled?: boolean;
};
type Rules = { extends: string[]; semanticCommits: string; ignorePaths: string[]; minimumReleaseAge: string; rebaseWhen: string; automerge: boolean; automergeType: string; automergeComment: string; ignoreTests: boolean; packageRules: Rule[]; customManagers: { managerFilePatterns: string[]; matchStrings: string[]; datasourceTemplate: string }[] };

const rules = JSON.parse(readFileSync(join(import.meta.dirname, "dependency-updates.json"), "utf8")) as Rules;

// The three names Renovate gives the platform where a repository names it: the workflow and the shared commands,
// the shared tools that a repository included until version 5, and the URL.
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

test("a release of platform keeps its tag in the two places that name it: Renovate writes no commit in its place", () => {
    // A repository names the platform by the tag of a release (shape.ts, at `Place`). Renovate would write the commit
    // of the tag over it, with the tag in a comment: the preset below asks that of every action.
    for (const repository of [...ours, "cocreiamo/any-other"]) assert.equal(forPlatformIn(repository).pinDigests, false, repository);
});

test("every other action is still written by its commit: only the rule of the platform says otherwise", () => {
    assert.ok(rules.extends.includes("helpers:pinGitHubActionDigests"));
    assert.equal((rules as { pinDigests?: boolean }).pinDigests, undefined);
    for (const rule of rules.packageRules.filter((rule) => rule.pinDigests !== undefined)) {
        assert.deepEqual(rule.matchPackageNames, platform);
        assert.equal(rule.matchManagers, undefined);
        assert.equal(rule.matchRepositories, undefined);
    }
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

test("a release of platform waits no days, and no rule names a repository: the roll-out holds it back run by run, from outside", () => {
    for (const repository of [...ours, "cocreiamo/any-other"]) assert.equal(forPlatformIn(repository).minimumReleaseAge, null, repository);
    // The rules are public: a list of repositories here would publish the names of private ones.
    assert.deepEqual(rules.packageRules.flatMap((rule) => rule.matchRepositories ?? []), []);
    // The rule of the roll-out (update/roll-out.ts) turns the release off before these: one that turned it on here would undo it.
    for (const rule of rules.packageRules.filter((rule) => platform.some((name) => rule.matchPackageNames?.includes(name)))) assert.equal(rule.enabled, undefined);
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

test("every update is named as a conventional commit, whatever the history of its repository", () => {
    // Without it Renovate reads the last commits of the repository and decides by itself: one whose history it does
    // not recognise got `Update dependency …`.
    assert.equal(rules.semanticCommits, "enabled");
    assert.ok(rules.extends.includes(":semanticCommitTypeAll(chore)"));
    for (const rule of rules.packageRules as (Rule & { semanticCommits?: string })[]) assert.equal(rule.semanticCommits, undefined);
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

const scorecard = ".github/workflows/scorecard.yml";
type OwnRules = { packageRules: Rule[] };
const ofThePlatform = JSON.parse(readFileSync(join(import.meta.dirname, "../renovate.json"), "utf8")) as OwnRules;
/** Whether Renovate proposes updates in this file: every rule that names the file, the later over the earlier, and the rules of the repository after the inherited ones. */
const updated = (file: string, own: Rule[]) => [...rules.packageRules, ...own].filter((rule) => rule.matchFileNames?.includes(file)).reduce((enabled, rule) => rule.enabled ?? enabled, true);

test("Node comes in one pull request, in every place that names it, and no rule holds it at a major", () => {
    // Renovate's own group: Node where the datasource is `node-version` (the tool in mise.toml, the pin of
    // runner-node/pins.yml) or `docker`, and @types/node, all named Node.js. Read in its
    // lib/config/presets/internal/group.preset.ts at 45.36.0, the version that update-dependencies.yml runs.
    assert.ok(rules.extends.includes("group:nodeJsWithTypes"));
    const naming = (rule: Rule) => (rule.matchPackageNames ?? []).some((name) => /^(@types\/)?node$/.test(name));
    assert.deepEqual(rules.packageRules.filter(naming), [], "a rule of ours names Node: the group is enough");
    assert.deepEqual(ofThePlatform.packageRules.filter(naming), []);
});

test("this repository names one Node, the same in every place", () => {
    const file = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");
    const version = /^node = "(\d+\.\d+\.\d+)"$/m.exec(file("mise.toml"))?.[1];
    assert.ok(version, "mise.toml names Node by a whole version, which Renovate moves with the other places");
    const major = version.split(".")[0]!;
    // What the commands run on, on a computer and in the image of a job, and what the programs of a runner node run on.
    assert.match(file("mise.lock"), new RegExp(`\\[\\[tools\\.node\\]\\]\\nversion = "${version.replaceAll(".", "\\.")}"\\n`));
    assert.equal(/^runner_node_node_version: (\S+)$/m.exec(file("runner-node/pins.yml"))?.[1], version);
    // The types are of the same major: they are numbered by themselves below it.
    assert.equal((JSON.parse(file("package.json")) as { devDependencies: Record<string, string> }).devDependencies["@types/node"]!.split(".")[0], major);
    // What a person reads and copies names the major alone, and moves with it.
    const said: [string, RegExp][] = [
        ["README.md", /run on Node (\d+) or newer/g], ["migrate/README.md", /exec node@(\d+) /g],
        ["inherited/README.md", /^node = "(\d+)"$/gm], ["inherited/README.md", /version (\d+) or newer/g],
        ["migrate/migrate.ts", /exec node@(\d+) /g], ["release/asked.ts", /exec node@(\d+) /g],
    ];
    for (const [path, pattern] of said) assert.deepEqual([...file(path).matchAll(pattern)].map((match) => match[1]), [major], `${path}: ${pattern.source}`);
});

test("no update is proposed in the scorecard.yml of a repository, which must be the one of the platform to the letter", () => {
    assert.equal(updated(scorecard, []), false);
    // check:shape compares this very path with the file of the platform.
    assert.match(readFileSync(join(import.meta.dirname, "shape.ts"), "utf8"), new RegExp(`"${scorecard.replaceAll(".", "\\.")}"`));
});

test("the scorecard.yml of the platform, the original, is still updated", () => {
    assert.equal(updated(scorecard, ofThePlatform.packageRules), true);
});

test("nothing else is turned off: the rule names that one file, and no other rule turns an update off", () => {
    const off = rules.packageRules.filter((rule) => rule.enabled !== undefined);
    assert.equal(off.length, 1);
    assert.deepEqual(Object.keys(off[0]!).toSorted(), ["description", "enabled", "matchFileNames"]);
    assert.deepEqual(off[0]!.matchFileNames, [scorecard]);
    for (const file of [".github/workflows/lifecycle.yml", "mise.toml", "package.json"]) assert.equal(updated(file, []), true, file);
});

const [manager, ...otherManagers] = rules.customManagers;
/**
 * What the manager reads in a line of mise.toml: nothing when it is not an include that it moves. Renovate tries each
 * of `matchStrings` by itself, and takes every match.
 */
const read = (line: string) => {
    const found = manager!.matchStrings.flatMap((each) => {
        const groups = new RegExp(each).exec(line)?.groups;
        return groups ? [{ ...groups }] : [];
    });
    assert.ok(found.length <= 1, `two of \`matchStrings\` read the same line: ${line}`);
    return found[0];
};
const platformInclude = (at: string) => `  "git::https://github.com/cocreiamo/platform.git//inherited/tasks?ref=${at}`;

test("the include of the shared commands is read by the tag of its release, and by nothing else", () => {
    assert.equal(otherManagers.length, 0);
    assert.equal(manager!.datasourceTemplate, "github-tags");
    assert.ok(new RegExp(manager!.managerFilePatterns[0]!.slice(1, -1)).test("mise.toml"));
    // The last line of a list may have no comma, and a person may write a comment after it.
    for (const end of ['",', '"', '", # the commands of the platform']) {
        assert.deepEqual(read(platformInclude(`v9.9.9${end}`)), { depName: "cocreiamo/platform", currentValue: "v9.9.9" }, end);
    }
    assert.deepEqual(read(platformInclude('v10.20.30",')), { depName: "cocreiamo/platform", currentValue: "v10.20.30" });
});

test("Renovate has one thing to write in that line, the tag: no commit is read beside it", () => {
    // With no `currentDigest` Renovate replaces the version where it stands, and the line stays a tag.
    const groups = read(platformInclude('v9.9.9",'));
    assert.deepEqual(Object.keys(groups!).toSorted(), ["currentValue", "depName"]);
    assert.equal(platformInclude('v9.9.9",').split(groups!.currentValue!).length, 2, "the tag is written once in the line");
});

test("the platform named by a commit, as every repository did until v9, is still read: Renovate then proposes the release that asks for the tag", () => {
    // check:shape of that release refuses the commit and gives the two lines to write; the migration writes them.
    assert.deepEqual(read(platformInclude(`${"1".repeat(40)}", # v8.1.0`)), { depName: "cocreiamo/platform", currentDigest: "1".repeat(40), currentValue: "v8.1.0" });
});

test("the include of the commands of another repository of ours is read by its commit and its version, whatever its folder", () => {
    for (const [repository, folder] of [["compliance", "mise-tasks"], ["any-other", "a/folder/of-commands"], ["with.a-dot", "tasks"]]) {
        // The last line of a list may have no comma.
        for (const comma of [",", ""]) {
            const line = `  "git::https://github.com/cocreiamo/${repository}.git//${folder}?ref=${"2".repeat(40)}"${comma} # v1.2.3`;
            assert.deepEqual(read(line), { depName: `cocreiamo/${repository}`, currentDigest: "2".repeat(40), currentValue: "v1.2.3" }, line);
        }
    }
});

test("each include of a mise.toml is read by itself", () => {
    const miseToml = `[task_config]\nincludes = [\n  "mise-tasks",\n${platformInclude('v9.9.9",')}\n  "git::https://github.com/cocreiamo/compliance.git//mise-tasks?ref=${"2".repeat(40)}", # v1.2.3\n]\n`;
    // Renovate looks for every match of each string in the file.
    const found = manager!.matchStrings.flatMap((each) => [...miseToml.matchAll(new RegExp(each, "g"))]).map((match) => `${match.groups!.depName} ${match.groups!.currentDigest?.[0] ?? "-"} ${match.groups!.currentValue}`);
    assert.deepEqual(found.toSorted(), ["cocreiamo/compliance 2 v1.2.3", "cocreiamo/platform - v9.9.9"]);
});

test("an include that Renovate could not move well is not read", () => {
    const commit = "3".repeat(40);
    for (const line of [
        // No release after the commit: a commit alone says nothing about what is newer.
        `  "git::https://github.com/cocreiamo/compliance.git//mise-tasks?ref=${commit}",`,
        // A branch in place of the commit: it is no version.
        `  "git::https://github.com/cocreiamo/compliance.git//mise-tasks?ref=main", # v1.2.3`,
        // A tag, for another repository than the platform: only the tags of the platform are kept from moving.
        `  "git::https://github.com/cocreiamo/compliance.git//mise-tasks?ref=v1.2.3",`,
        `  "git::https://github.com/cocreiamo/platform-of-somebody.git//mise-tasks?ref=v1.2.3",`,
        // The platform at a branch, or at a tag that is not a release of three numbers: check:shape refuses them.
        platformInclude('main",'),
        platformInclude('develop", # v9.9.9'),
        platformInclude('v9",'),
        platformInclude('v9.9",'),
        platformInclude('v9.9.9-rc.1",'),
        platformInclude('v9.9.9.9",'),
        // A repository that is not ours.
        `  "git::https://github.com/somebody/commands.git//mise-tasks?ref=${commit}", # v1.2.3`,
        `  "git::https://github.com/somebody/platform.git//inherited/tasks?ref=v9.9.9",`,
        `  "git::https://github.com/cocreiamo/compliance.git.example.com/x.git//mise-tasks?ref=${commit}", # v1.2.3`,
        // The address in a comment or in a sentence, not as an include.
        `# see github.com/cocreiamo/compliance.git//mise-tasks?ref=${commit}", # v1.2.3`,
        `# see github.com/cocreiamo/platform.git//inherited/tasks?ref=v9.9.9",`,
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

test("a major of the platform runs its migration in the pull request, with commands that the workflow allows and no other", () => {
    const major = (rules.packageRules as (Rule & { matchUpdateTypes?: string[]; postUpgradeTasks?: { commands: string[]; executionMode: string } })[]).filter((rule) => rule.postUpgradeTasks !== undefined);
    assert.equal(major.length, 1);
    assert.deepEqual(major[0]!.matchUpdateTypes, ["major"]);
    assert.deepEqual(major[0]!.matchPackageNames, platform);
    assert.equal(major[0]!.postUpgradeTasks!.executionMode, "branch");
    const workflow = readFileSync(join(import.meta.dirname, "../.github/workflows/update-dependencies.yml"), "utf8");
    const allowed = (JSON.parse(/RENOVATE_ALLOWED_COMMANDS: '(.*)'$/m.exec(workflow)![1]!) as string[]).map((each) => new RegExp(each));
    const commands = major[0]!.postUpgradeTasks!.commands.map((command) => command.replaceAll("{{{newValue}}}", "v9.0.0"));
    assert.equal(commands.length, allowed.length);
    for (const command of commands) assert.equal(allowed.filter((each) => each.test(command)).length, 1, command);
    assert.equal(commands.at(-1), "node /tmp/platform-v9.0.0/migrate/migrate.ts");
    // Nothing but a version goes where the version goes: a tag such as `v9.0.0; curl x` starts nothing.
    for (const each of allowed) assert.ok(!each.test(`${commands[0]}; curl x`) && !each.test(commands[1]!.replace("v9.0.0 ", "v9.0.0;x ")));
});
