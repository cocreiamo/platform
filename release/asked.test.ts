import assert from "node:assert/strict";
import { test } from "node:test";
import { commitsSince, kindNeeded, newest, refsOf, refusals, environmentOf, type Asked, type Environment } from "./asked.ts";
import { repositories } from "../migrate/fixtures.ts";
import { breakingReleases } from "../migrate/migration.ts";

const TESTED = "a".repeat(40);
const LATER = "b".repeat(40);
const NAMED = { 9: "step 11: something moves" };
const FIXTURES = { v8: {} };
const GUARDED: Environment = { reviewers: 1, branches: ["main"] };

/** A release that may go out: a new command since v8.2.0, asked as v8.3.0 on the tested commit of main. */
const good: Asked = {
    version: "v8.3.0",
    notes: "Nothing to do for a repository that follows v8.",
    ref: "refs/heads/main",
    commit: TESTED,
    main: TESTED,
    mainGreen: TESTED,
    tags: ["v8.2.0", "v8.1.0", "v0.15.0", "v10.0.0-rc.1", "not-a-version"],
    since: ["Merge pull request #1 from cocreiamo/feat/x", "feat: a new command", "fix(provide): a typo\n\nWith a body."],
    environment: GUARDED,
};

const refused = (changed: Partial<Asked>, named: Record<number, string> = NAMED, fixtures: Record<string, unknown> = FIXTURES) => refusals({ ...good, ...changed }, named, fixtures);

test("a release asked on the tested commit of main, with the next version that its commits need, may go out", () => {
    assert.deepEqual(refused({}), []);
    // A wider kind than the commits say is the choice of who asks: a change can break with no commit that says so.
    assert.deepEqual(refused({ version: "v9.0.0" }), []);
    assert.deepEqual(refused({ version: "v8.2.1", since: ["fix: a typo", "chore(deps): update x"] }), []);
    assert.deepEqual(refused({ version: "v8.3.0", since: ["fix: a typo"] }), []);
    // The first release of a repository.
    assert.deepEqual(refused({ version: "v0.1.0", tags: [] }), []);
});

test("each thing that is wrong refuses the release, with one line that says what to do", () => {
    const cases: [string, Partial<Asked>, RegExp][] = [
        ["a version that is not vX.Y.Z", { version: "8.3.0" }, /^`8\.3\.0` is not a version such as v1\.2\.3$/],
        ["a pre-release", { version: "v8.3.0-rc.1" }, /^`v8\.3\.0-rc\.1` is not a version such as v1\.2\.3$/],
        ["a version with a zero in front", { version: "v8.03.0" }, /is not a version/],
        ["a version with a line break", { version: "v8.3.0\nv9.0.0" }, /is not a version/],
        ["no notes", { notes: " \n" }, /^The notes are empty: say what a repository that follows the platform must do, or that it has nothing to do$/],
        ["another branch", { ref: "refs/heads/fix/x" }, /^A release is asked on main, and this run is on refs\/heads\/fix\/x: start the workflow again on the branch main$/],
        ["a tag as the place", { ref: "refs/tags/v8.2.0" }, /this run is on refs\/tags\/v8\.2\.0/],
        ["main moved after the run started", { main: LATER }, new RegExp(`^main is at ${LATER} now, and this run started at ${TESTED}: ask again`)],
        ["a commit that has not passed every test", { commit: LATER, main: LATER }, new RegExp(`^main is at ${LATER} and main-green at ${TESTED}: this commit has not passed every test yet\\. Wait for platform-ci on main, then ask again$`)],
        ["no main-green", { mainGreen: undefined }, /^main-green is not there: no commit of main is known to have passed every test$/],
        ["no main", { main: undefined }, /^main is not there$/],
        ["a version that exists", { version: "v8.2.0" }, /^v8\.2\.0 exists already, and a version is never made twice\. After v8\.2\.0 comes v8\.2\.1, v8\.3\.0 or v9\.0\.0$/],
        ["an older version", { version: "v8.1.1" }, /^v8\.1\.1 does not follow v8\.2\.0, the newest release\. After v8\.2\.0 comes v8\.2\.1, v8\.3\.0 or v9\.0\.0$/],
        ["a version that skips one", { version: "v8.4.0" }, /^v8\.4\.0 does not follow v8\.2\.0/],
        ["a major that skips one", { version: "v10.0.0" }, /^v10\.0\.0 does not follow v8\.2\.0/],
        ["a minor that keeps the patch", { version: "v8.3.1" }, /^v8\.3\.1 does not follow v8\.2\.0/],
        ["a patch for a new thing", { version: "v8.2.1" }, /^v8\.2\.1 is a patch, and a commit since v8\.2\.0 adds something \(`feat: a new command`\): ask for v8\.3\.0$/],
        ["a minor for a breaking change", { since: ["feat!: a repository names the platform by tag"] }, /^v8\.3\.0 is a minor, and a commit since v8\.2\.0 breaks what a repository relies on \(`feat!: a repository names the platform by tag`\): ask for v9\.0\.0$/],
        ["a patch for a breaking change said in the body", { version: "v8.2.1", since: ["fix: the name\n\nBREAKING CHANGE: the old name is gone"] }, /^v8\.2\.1 is a patch, .* breaks what a repository relies on \(`fix: the name`\): ask for v9\.0\.0$/],
        ["nothing new", { since: [] }, /^No commit since v8\.2\.0: there is nothing to release$/],
        ["no environment", { environment: undefined }, /^The environment `release` of this repository is not there, so nobody would be asked before the tag\. .*cocreiamo\/organization/],
        ["an environment that asks nobody", { environment: { reviewers: 0, branches: ["main"] } }, /^The environment `release` asks nobody to approve/],
        ["an environment open to every branch", { environment: { reviewers: 1, branches: undefined } }, /^The environment `release` lets every branch in: only `main` may/],
        ["an environment open to another branch", { environment: { reviewers: 1, branches: ["main", "release/*"] } }, /^The environment `release` lets `main`, `release\/\*` in: only `main` may/],
    ];
    for (const [what, changed, line] of cases) {
        const lines = refused(changed);
        assert.equal(lines.length, 1, `${what}: ${JSON.stringify(lines)}`);
        assert.match(lines[0]!, line, what);
        assert.ok(!lines[0]!.includes("\n"), `${what}: one line`);
    }
});

test("a major is refused until the migration carries it, before any tag", () => {
    const [line, ...more] = refused({ version: "v9.0.0" }, {}, {});
    assert.deepEqual(more, []);
    assert.match(line!, /^v9\.0\.0 is a breaking release, and the migration does not carry it\. `breakingReleases` of migrate\/migration\.ts has no line for 9: .*has no `v8`.*\. Merge what is missing, then ask again$/);
    assert.doesNotMatch(line!, /tag stays/);
    // With the migration of today: the next major is not carried yet, the last one is.
    const last = Math.max(...Object.keys(breakingReleases).map(Number));
    assert.equal(refusals({ ...good, version: `v${last + 1}.0.0`, tags: [`v${last}.4.2`] }, breakingReleases, repositories).length, 1);
    assert.deepEqual(refusals({ ...good, version: `v${last}.0.0`, tags: [`v${last - 1}.4.2`] }, breakingReleases, repositories), []);
});

test("everything that is wrong is said together", () => {
    const lines = refused({ version: "v8.2.1", notes: "", ref: "refs/heads/x", environment: undefined });
    assert.equal(lines.length, 4, lines.join("\n"));
});

test("the newest release is the greatest version, read as numbers, and no pre-release or other tag", () => {
    assert.equal(newest(["v8.2.0", "v8.10.0", "v8.9.9", "v10.0.0-rc.1", "v08.11.0", "latest"]), "v8.10.0");
    assert.equal(newest(["v9.0.0", "v10.0.0"]), "v10.0.0");
    assert.equal(newest([]), undefined);
});

test("the kind that the commits need is read from their first line and their footer", () => {
    const cases: [string[], "patch" | "minor" | "major"][] = [
        [["fix: a typo", "chore: tidy", "Merge pull request #1 from x/y"], "patch"],
        [["fix: a typo", "feat(provide): a domain"], "minor"],
        [["feat: one", "fix!: two"], "major"],
        [["refactor(lib)!: no more default"], "major"],
        [["fix: a\n\nBREAKING-CHANGE: b"], "major"],
        // Words in the middle of a text are not a footer, and `feature` is not `feat`.
        [["fix: a\n\nThis is no BREAKING CHANGE: really"], "patch"],
        [["feature: x", "docs: what feat: means"], "patch"],
    ];
    for (const [messages, kind] of cases) assert.equal(kindNeeded(messages).kind, kind, messages.join(" | "));
});

test("the refs are read from what git ls-remote writes, a tag with a message by its name and its commit", () => {
    const OBJECT = "c".repeat(40);
    const written = [`${TESTED}\trefs/heads/main`, `${LATER}\trefs/heads/main-green`, `${OBJECT}\trefs/tags/v8.2.0`, `${TESTED}\trefs/tags/v8.2.0^{}`, `${LATER}\trefs/tags/v8.1.0`, `${TESTED}\trefs/pull/1/head`, ""].join("\n");
    assert.deepEqual(refsOf(written), { main: TESTED, mainGreen: LATER, tags: ["v8.2.0", "v8.1.0"], commits: { "v8.2.0": TESTED, "v8.1.0": LATER } });
    assert.deepEqual(refsOf(""), { main: undefined, mainGreen: undefined, tags: [], commits: {} });
});

test("the commits since the newest release are asked of git by the commit of its tag, and all of them before the first release", () => {
    assert.deepEqual(commitsSince(["v8.2.0", "v8.1.0"], { "v8.2.0": LATER, "v8.1.0": "x" }, TESTED), ["log", "--format=%B%x00", `${LATER}..${TESTED}`]);
    assert.deepEqual(commitsSince([], {}, TESTED), ["log", "--format=%B%x00", TESTED]);
});

test("the environment is read from the two answers of GitHub, and an answer that is no answer stops the command", () => {
    const reviewers = { protection_rules: [{ type: "wait_timer" }, { type: "required_reviewers", reviewers: [{ type: "User" }] }], deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } };
    const policies = { branch_policies: [{ name: "main", type: "branch" }] };
    assert.deepEqual(environmentOf([200, reviewers], [200, policies]), GUARDED);
    assert.equal(environmentOf([404, { message: "Not Found" }], [404, {}]), undefined);
    assert.deepEqual(environmentOf([200, { protection_rules: [], deployment_branch_policy: null }], [200, { branch_policies: [] }]), { reviewers: 0, branches: undefined });
    // "Protected branches only" is a rule about another list, which this command does not read: it is not `main` alone.
    assert.deepEqual(environmentOf([200, { ...reviewers, deployment_branch_policy: { protected_branches: true, custom_branch_policies: false } }], [200, { branch_policies: [] }]), { reviewers: 1, branches: undefined });
    // A tag pattern is not a branch: it is named as it is, and refused as one more way in.
    assert.deepEqual(environmentOf([200, reviewers], [200, { branch_policies: [{ name: "main", type: "branch" }, { name: "v*", type: "tag" }] }])?.branches, ["main", "tag v*"]);
    assert.throws(() => environmentOf([500, { message: "down" }], [200, policies]), /Cannot read the environment `release`: GitHub answered 500 down/);
    assert.throws(() => environmentOf([200, reviewers], [403, { message: "no" }]), /Cannot read which branches .* 403 no/);
});
