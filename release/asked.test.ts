import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { imageOf, INPUTS, lineFor, tagOf } from "../job-image/job-image.ts";
import { commitsSince, kindNeeded, newest, refsOf, refusals, releaseCommand, type Asked } from "./asked.ts";
import { repositories } from "../migrate/fixtures.ts";
import { breakingReleases } from "../migrate/migration.ts";

const TESTED = "a".repeat(40);
const LATER = "b".repeat(40);
const NAMED = { 9: "step 11: something moves" };
const FIXTURES = { v8: {} };

/** A release that may go out: a new command since v8.2.0, asked as v8.3.0 on the tested commit of main. */
const good: Asked = {
    version: "v8.3.0",
    commit: TESTED,
    main: TESTED,
    tags: ["v8.2.0", "v8.1.0", "v0.15.0", "v10.0.0-rc.1", "not-a-version"],
    since: ["Merge pull request #1 from cocreiamo/feat/x", "feat: a new command", "fix(provide): a typo\n\nWith a body."],
    image: { builtFrom: "inputs-0123456789abcdef", inputs: "inputs-0123456789abcdef" },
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
        ["a commit that main does not hold", { main: LATER }, new RegExp(`^main is at ${LATER}, and this is ${TESTED}: a release names the commit that main holds`)],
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
        ["an image of a job built from other files", { image: { builtFrom: "inputs-0123456789abcdef", inputs: "inputs-fedcba9876543210" } }, /^verify\.yml names an image of a job that was built from inputs-0123456789abcdef, and the files of this commit are inputs-fedcba9876543210: .*`mise run job-image:renew` on main.*ask again$/],
        ["an image of a job that does not say what it was built from", { image: { builtFrom: undefined, inputs: "inputs-fedcba9876543210" } }, /^verify\.yml does not say which files the image of a job was built from: .*# inputs-/],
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
    const lines = refused({ version: "v8.2.1", main: LATER, image: { builtFrom: undefined, inputs: "inputs-fedcba9876543210" } });
    assert.equal(lines.length, 3, lines.join("\n"));
});

// Seen on 2026-12-25: verify.yml named an image with Node 24 after Node 26 had moved everywhere else, and nothing
// failed, because a job installs the tool that its image lacks. This follows the files of the image from a change
// to the release, with the real files of a repository and no Docker.
test("when the Dockerfile or a file that it copies changes, the release is refused until verify.yml names the image of the new files", () => {
    const repository = mkdtempSync(join(tmpdir(), "release-image-"));
    for (const file of INPUTS.map((path) => (path === ".mise/locks" ? ".mise/locks/npm-x" : path))) {
        mkdirSync(join(repository, dirname(file)), { recursive: true });
        writeFileSync(join(repository, file), file);
    }
    mkdirSync(join(repository, ".github/workflows"));
    const name = (digest: string) => writeFileSync(join(repository, ".github/workflows/verify.yml"), `jobs:\n  verify:\n    container:\n      ${lineFor(digest, tagOf(repository))}\n`);
    name(`sha256:${"1".repeat(64)}`);
    assert.deepEqual(refused({ image: imageOf(repository) }), []);
    for (const [index, file] of ["job-image/Dockerfile", "mise.lock", ".mise/locks/npm-x", "job-image/packages", ".github/actions/mise/action.yml"].entries()) {
        writeFileSync(join(repository, file), `changed ${index}`);
        const lines = refused({ image: imageOf(repository) });
        assert.equal(lines.length, 1, `${file} changed, and the digest did not`);
        assert.match(lines[0] ?? "", /^verify\.yml names an image of a job that was built from inputs-[0-9a-f]{16}, and the files of this commit are inputs-[0-9a-f]{16}/, file);
        // The image of the new files is published, and its line written where the old one was.
        name(`sha256:${String(index + 2).repeat(64)}`);
        assert.deepEqual(refused({ image: imageOf(repository) }), [], file);
    }
    // A digest alone, as verify.yml had it until 2026-12-26, says nothing of what built it.
    writeFileSync(join(repository, ".github/workflows/verify.yml"), `      image: ghcr.io/cocreiamo/job@sha256:${"1".repeat(64)}\n`);
    assert.match(refused({ image: imageOf(repository) })[0] ?? "", /^verify\.yml does not say/);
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
    const written = [`${TESTED}\trefs/heads/main`, `${OBJECT}\trefs/tags/v8.2.0`, `${TESTED}\trefs/tags/v8.2.0^{}`, `${LATER}\trefs/tags/v8.1.0`, `${TESTED}\trefs/pull/1/head`, ""].join("\n");
    assert.deepEqual(refsOf(written), { main: TESTED, tags: ["v8.2.0", "v8.1.0"], commits: { "v8.2.0": TESTED, "v8.1.0": LATER } });
    assert.deepEqual(refsOf(""), { main: undefined, tags: [], commits: {} });
});

test("the commits since the newest release are asked of git by the commit of its tag, and all of them before the first release", () => {
    assert.deepEqual(commitsSince(["v8.2.0", "v8.1.0"], { "v8.2.0": LATER, "v8.1.0": "x" }, TESTED), ["log", "--format=%B%x00", `${LATER}..${TESTED}`]);
    assert.deepEqual(commitsSince([], {}, TESTED), ["log", "--format=%B%x00", TESTED]);
});

test("the release is made by GitHub on the commit, and a major says first what a repository must do", () => {
    assert.deepEqual(releaseCommand("v8.3.0", TESTED, NAMED, "v8.2.0"), ["release", "create", "v8.3.0", "--target", TESTED, "--title", "v8.3.0", "--generate-notes", "--notes-start-tag", "v8.2.0"]);
    assert.deepEqual(releaseCommand("v0.1.0", TESTED, NAMED, undefined), ["release", "create", "v0.1.0", "--target", TESTED, "--title", "v0.1.0", "--generate-notes"]);
    const major = releaseCommand("v9.0.0", TESTED, NAMED, "v8.2.0");
    assert.equal(major.at(-2), "--notes");
    assert.match(major.at(-1)!, /^What a repository that follows the platform must do: step 11: something moves\n\n    git clone --depth 1 --branch v9\.0\.0 /);
    // A minor of a major that has a line says nothing of it: the migration was for its first release.
    assert.ok(!releaseCommand("v9.1.0", TESTED, NAMED, "v9.0.0").includes("--notes"));
});
