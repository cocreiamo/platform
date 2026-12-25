import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fakeGitHub } from "../lib/fake-github.ts";
import { AT_A_TIME, kindOf, look, mainOf, stage, type Member } from "./roll-out.ts";

const PLATFORM = "us/platform";
const [OLD, NEW] = ["v9.3.0", "v9.4.0"];
const NOW = new Date("2026-12-25T12:00:00Z");
const DOMAIN = "version: 1\ndomain: { name: a.example, records: {} }\n";
const SITE = `${DOMAIN}publish:\n  site: { built-files: _site, worker: a-www }\n`;
const WORDPRESS = `${DOMAIN}publish:\n  wordpress-theme: { built-files: _theme }\nhosting: { address: "ssh://u@h:22/www", host-key: ssh-ed25519 AAAA }\n`;

// What decides, with no GitHub: the repositories as one look found them.

const member = (name: string, state: Member["state"], more: Partial<Member> = {}): Member => ({ name: `us/${name}`, private: false, kind: "plain", state, mainIsGreen: true, ...more });
const names = (members: Member[]) => members.map((each) => each.name.slice(3));

test("a new release goes first to one repository of each kind, and is held back in every other", () => {
    const { next, held, stopped } = stage([member("b", "behind"), member("a", "behind"), member("c", "behind"), member("site-b", "behind", { kind: "site" }), member("site-a", "behind", { kind: "site" })]);
    assert.deepEqual(names(next), ["a", "site-a"]);
    assert.deepEqual(names(held), ["b", "c", "site-b"]);
    assert.deepEqual(stopped, []);
});

test("while a canary is on its way, with its pull request open or its run on main not ended, no other repository gets the release", () => {
    for (const state of ["open", "pending"] as const) {
        const { next, held } = stage([member("a", state), member("b", "behind"), member("site-a", "green", { kind: "site" }), member("site-b", "behind", { kind: "site" })]);
        assert.deepEqual(names(next), [], state);
        assert.deepEqual(names(held), ["b", "site-b"], state);
    }
});

test("a kind whose canary is not green yet keeps every kind waiting, also the ones that are proved", () => {
    assert.deepEqual(names(stage([member("a", "green"), member("b", "behind"), member("site-a", "pending", { kind: "site" })]).next), []);
});

test("when the canary of every kind is green the others follow, five at a time, by name", () => {
    const others = ["h", "c", "g", "d", "f", "e", "b"].map((name) => member(name, "behind"));
    const { next, held } = stage([member("a", "green"), ...others, member("site-a", "green", { kind: "site" }), member("site-b", "behind", { kind: "site" })]);
    assert.equal(AT_A_TIME, 5);
    assert.deepEqual(names(next), ["b", "c", "d", "e", "f"]);
    assert.deepEqual(names(held), ["g", "h", "site-b"]);
});

test("no more than five repositories are on their way at once: the next ones take the places that became free", () => {
    const { next } = stage([member("a", "green"), member("b", "green"), member("c", "open"), member("d", "pending"), member("e", "open"), member("f", "behind"), member("g", "behind"), member("h", "behind")]);
    assert.deepEqual(names(next), ["f", "g"]);
    assert.deepEqual(names(stage([member("a", "green"), ...["b", "c", "d", "e", "f"].map((name) => member(name, "open")), member("g", "behind")]).next), []);
});

test("the canaries take the same places: six kinds start five canaries, and the sixth when one has ended", () => {
    const kinds = ["k1", "k2", "k3", "k4", "k5", "k6"].map((kind) => member(`${kind}-a`, "behind", { kind }));
    assert.deepEqual(names(stage(kinds).next), ["k1-a", "k2-a", "k3-a", "k4-a", "k5-a"]);
});

test("a red canary stops the roll-out: nothing is next, and the repository is named as the one that stopped it", () => {
    const { next, held, stopped } = stage([member("a", "red"), member("b", "behind"), member("site-a", "behind", { kind: "site" })]);
    assert.deepEqual(names(next), []);
    assert.deepEqual(names(held), ["b", "site-a"]);
    assert.deepEqual(names(stopped), ["a"]);
});

test("a red repository after the canaries stops it too, and so does a pull request of the release that does not merge", () => {
    for (const state of ["red", "stuck"] as const) {
        const { next, stopped } = stage([member("a", "green"), member("b", state), member("c", "behind")]);
        assert.deepEqual(names(next), [], state);
        assert.deepEqual(names(stopped), ["b"], state);
    }
});

test("a stop does not hold back a repository that has its pull request already: Renovate would close it", () => {
    const { held } = stage([member("a", "red"), member("b", "open"), member("c", "stuck"), member("d", "pending"), member("e", "behind")]);
    assert.deepEqual(names(held), ["e"]);
});

test("a repository whose main is not green before the release is no canary while another of its kind is, and comes last", () => {
    const broken = member("a", "behind", { mainIsGreen: false });
    assert.deepEqual(names(stage([broken, member("b", "behind"), member("c", "behind")]).next), ["b"]);
    assert.deepEqual(names(stage([broken, member("b", "green"), ...["c", "d", "e", "f", "g", "h"].map((name) => member(name, "behind"))]).next), ["c", "d", "e", "f", "g"]);
    // The only one of its kind is its canary all the same: nothing else can prove the kind.
    assert.deepEqual(names(stage([broken, member("site-a", "behind", { kind: "site" })]).next), ["a", "site-a"]);
});

test("when every repository follows the release nothing is held back, and a red main stops nothing: it is not this command's to report", () => {
    assert.deepEqual(stage([member("a", "green"), member("b", "red"), member("c", "pending")]), { next: [], held: [], stopped: [] });
});

// The kind of a repository: what the merge of a release starts there, and on whose machines.

test("the kind of a repository is what the merge of a release runs on its main, read from its resources.yaml, and whether it is private", () => {
    assert.equal(kindOf("", false), "public: nothing after the merge");
    assert.equal(kindOf("", true), "private: nothing after the merge");
    assert.equal(kindOf(DOMAIN, true), "private: provide");
    assert.equal(kindOf(SITE, true), "private: verify build, provide, publish-site");
    assert.equal(kindOf(WORDPRESS, true), "private: verify build, provide, publish-wordpress-theme");
    assert.equal(kindOf(`${SITE}tag-manager: {}\n`, false), "public: verify build, provide, publish-site, publish-tag-manager");
});

test("a resources.yaml that cannot be read is a kind of its own, and stops no other repository", () => {
    assert.equal(kindOf("domain: [", true), "private: a resources.yaml that this version does not read");
});

// The run on main: the check suites of GitHub Actions on the commit that main holds.

const suite = (conclusion: string | null, more: { app?: string; branch?: string } = {}) => ({ app: { slug: more.app ?? "github-actions" }, head_branch: more.branch ?? "main", status: conclusion === null ? "in_progress" : "completed", conclusion });

test("main is green when every run of GitHub Actions on its commit ended well, or was skipped", () => {
    assert.equal(mainOf([suite("success"), suite("skipped"), suite("neutral")], "main"), "green");
});

test("main is red when one run ended any other way, and waits while one has not ended or none has started", () => {
    for (const conclusion of ["failure", "cancelled", "timed_out", "startup_failure", "action_required"]) assert.equal(mainOf([suite("success"), suite(conclusion)], "main"), "red", conclusion);
    assert.equal(mainOf([suite("success"), suite(null)], "main"), "pending");
    assert.equal(mainOf([suite("failure"), suite(null)], "main"), "red");
    assert.equal(mainOf([], "main"), "pending");
});

test("the suites of other apps, which never end, and the runs of the merge queue on its own branch, do not count", () => {
    // Seen on 2026-12-25: the Apps of the queue and of the broker each leave a suite `queued` on every commit, and the
    // queue's run is on the same commit as main when main is moved to what the queue tested.
    const others = [{ ...suite(null, { app: "trunk-io" }), status: "queued" }, { ...suite(null, { app: "a-broker" }), status: "queued" }];
    assert.equal(mainOf([...others, suite("success")], "main"), "green");
    assert.equal(mainOf([...others, suite("success", { branch: "trunk-merge/pr-1/0a1b" })], "main"), "pending");
    assert.equal(mainOf([...others, suite("failure", { branch: "trunk-merge/pr-1/0a1b" }), suite("success")], "main"), "green");
});

// The whole look, with GitHub answering.

interface Repository {
    private?: boolean;
    /** The release that main calls; undefined for a repository that does not call the platform. */
    follows?: string;
    resources?: string;
    /** How the runs on main ended; null while one runs. */
    main?: (string | null)[];
    /** An open pull request of Renovate for the platform: the release it proposes, and when its last commit was made. */
    proposed?: { release: string; at: string; branch?: string };
    issues?: { number: number; title: string; body: string; pull_request?: object }[];
}

const file = (text: string): [number, unknown] => [200, { content: Buffer.from(text).toString("base64") }];
const calls = (release: string) => `name: lifecycle\njobs:\n  lifecycle:\n    # uses: ${PLATFORM}/.github/workflows/lifecycle.yml@v0.0.1\n    uses: ${PLATFORM}/.github/workflows/lifecycle.yml@${release}\n`;

function organization(repositories: Record<string, Repository>, latest = NEW) {
    const answers: Record<string, [number, unknown]> = {
        "GET installation/repositories?per_page=100&page=1": [200, { repositories: Object.entries(repositories).map(([name, each]) => ({ full_name: `us/${name}`, private: each.private ?? false, archived: false, default_branch: "main" })) }],
        [`GET repos/${PLATFORM}/releases/latest`]: [200, { tag_name: latest }],
    };
    for (const [name, each] of Object.entries(repositories)) {
        const at = `repos/us/${name}`;
        if (each.follows !== undefined) answers[`GET ${at}/contents/.github/workflows/lifecycle.yml?ref=main`] = file(calls(each.follows));
        if (each.resources !== undefined) answers[`GET ${at}/contents/resources.yaml?ref=main`] = file(each.resources);
        answers[`GET ${at}/commits/main/check-suites?per_page=100`] = [200, { check_suites: (each.main ?? ["success"]).map((conclusion) => suite(conclusion)) }];
        const pulls = [{ number: 3, head: { ref: "renovate/typescript-6.x", sha: "c".repeat(40) } }, ...(each.proposed ? [{ number: 7, head: { ref: each.proposed.branch ?? "renovate/platform", sha: "b".repeat(40) } }] : [])];
        answers[`GET ${at}/pulls?state=open&per_page=100`] = [200, pulls];
        if (each.proposed) {
            answers[`GET ${at}/contents/.github/workflows/lifecycle.yml?ref=${"b".repeat(40)}`] = file(calls(each.proposed.release));
            answers[`GET ${at}/commits/${"b".repeat(40)}`] = [200, { commit: { committer: { date: each.proposed.at } } }];
        }
        answers[`GET ${at}/issues?state=open&per_page=100`] = [200, each.issues ?? []];
        answers[`POST ${at}/issues`] = [201, { number: 9 }];
        for (const issue of each.issues ?? []) answers[`PATCH ${at}/issues/${issue.number}`] = [200, {}];
    }
    return fakeGitHub(answers);
}

const NAMES = ["us/platform", "https://github.com/us/platform.git"];
const lookAt = (github: ReturnType<typeof fakeGitHub>, everyUpdate = false) => look(github.ask, { platform: PLATFORM, names: NAMES, now: NOW, everyUpdate });
/** The repositories that the rule for Renovate holds the release back in. */
const heldIn = (config: string) => (JSON.parse(config) as { packageRules: { matchRepositories: string[] }[] }).packageRules.flatMap((rule) => rule.matchRepositories);

test("the look starts Renovate with one rule: the release is turned off in the repositories that wait, by name, and in no other", async () => {
    const github = organization({ a: { follows: OLD }, b: { follows: OLD }, "site-a": { follows: OLD, resources: SITE, private: true }, "site-b": { follows: OLD, resources: SITE, private: true } });
    const { run, config } = await lookAt(github);
    assert.equal(run, true);
    assert.deepEqual(JSON.parse(config).packageRules.map(({ description, ...rule }: { description: string }) => rule), [{ matchPackageNames: NAMES, matchRepositories: ["us/b", "us/site-b"], enabled: false }]);
    assert.deepEqual(github.writes(), []);
});

test("a repository that does not call the platform is not in the roll-out: Renovate treats it as before", async () => {
    const { config } = await lookAt(organization({ a: { follows: OLD }, b: { follows: OLD }, alone: {}, [PLATFORM.slice(3)]: {} }));
    assert.deepEqual(heldIn(config), ["us/b"]);
});

test("a repository that is archived is left out", async () => {
    const github = organization({ a: { follows: OLD }, b: { follows: OLD } });
    const listed = await github.ask("GET", "installation/repositories?per_page=100&page=1");
    listed.body.repositories[0].archived = true;
    assert.deepEqual(heldIn((await lookAt(github)).config), []);
});

test("a look every half hour starts Renovate only when a repository is next", async () => {
    const waiting = { a: { follows: NEW, main: [null] }, b: { follows: OLD } };
    assert.equal((await lookAt(organization(waiting))).run, false);
    assert.equal((await lookAt(organization({ a: { follows: NEW }, b: { follows: OLD } }))).run, true);
    assert.equal((await lookAt(organization({ a: { follows: NEW }, b: { follows: NEW } }))).run, false);
});

test("the run of every week, and a run by hand, start Renovate whatever the roll-out waits for, and hold back the same repositories", async () => {
    const waiting = { a: { follows: NEW, main: [null] }, b: { follows: OLD } };
    const { run, config } = await lookAt(organization(waiting), true);
    assert.equal(run, true);
    assert.deepEqual(heldIn(config), ["us/b"]);
    const done = await lookAt(organization({ a: { follows: NEW }, b: { follows: NEW } }), true);
    assert.deepEqual([done.run, JSON.parse(done.config)], [true, { packageRules: [] }]);
});

test("the canary is watched on main: green there sends the release on, to the others of every kind", async () => {
    const { config, run } = await lookAt(organization({ a: { follows: NEW }, b: { follows: OLD }, c: { follows: OLD }, "site-a": { follows: NEW, resources: SITE }, "site-b": { follows: OLD, resources: SITE } }));
    assert.equal(run, true);
    assert.deepEqual(heldIn(config), []);
});

test("an open pull request for the release is a repository on its way; one for an older release is not, and is held back until its turn", async () => {
    const at = "2026-12-25T11:30:00Z";
    const repositories = { a: { follows: NEW }, b: { follows: OLD, proposed: { release: NEW, at } }, c: { follows: OLD, proposed: { release: OLD, at } }, ...Object.fromEntries(["d", "e", "f", "g", "h"].map((name) => [name, { follows: OLD }])) };
    // b is on its way; four places are free: c, d, e, f. g and h wait.
    assert.deepEqual(heldIn((await lookAt(organization(repositories))).config), ["us/g", "us/h"]);
    const major = { a: { follows: OLD, proposed: { release: NEW, at, branch: "renovate/major-platform" } }, b: { follows: OLD } };
    assert.equal((await lookAt(organization(major))).run, false);
});

const TITLE = "A release of the platform is red here";

test("a canary that is red on main stops the roll-out and gets one issue, in its own repository, that says what is red and how it goes on", async () => {
    const github = organization({ a: { follows: NEW, main: ["success", "failure"], private: true }, b: { follows: OLD } });
    const { run, config, lines } = await lookAt(github);
    assert.equal(run, false);
    assert.deepEqual(heldIn(config), ["us/b"]);
    const [written, ...more] = github.writes();
    assert.deepEqual(more, []);
    assert.ok(written!.startsWith("POST repos/us/a/issues "), written);
    const issue = JSON.parse(written!.slice("POST repos/us/a/issues ".length)) as { title: string; body: string };
    assert.equal(issue.title, TITLE);
    assert.match(issue.body, /v9\.4\.0/);
    assert.match(issue.body, /https:\/\/github\.com\/us\/a\/commits\/main/);
    assert.match(issue.body, /goes on by itself/);
    assert.match(lines.join("\n"), /stopped/);
});

test("the next look finds that issue and writes nothing: one issue, however long the canary stays red", async () => {
    const red = { a: { follows: NEW, main: ["failure"] }, b: { follows: OLD } };
    const first = organization(red);
    await lookAt(first);
    const { body } = JSON.parse(first.writes()[0]!.slice("POST repos/us/a/issues ".length)) as { body: string };
    const second = organization({ ...red, a: { ...red.a, issues: [{ number: 2, title: TITLE, body: "of a pull request", pull_request: {} }, { number: 4, title: TITLE, body }] } });
    await lookAt(second);
    assert.deepEqual(second.writes(), []);
});

test("the issue of an earlier release is updated for this one, not opened again", async () => {
    const github = organization({ a: { follows: NEW, main: ["failure"], issues: [{ number: 4, title: TITLE, body: "v9.3.0 was red" }] }, b: { follows: OLD } });
    await lookAt(github);
    assert.equal(github.writes().length, 1);
    assert.ok(github.writes()[0]!.startsWith("PATCH repos/us/a/issues/4 "));
    assert.match(github.writes()[0]!, /v9\.4\.0/);
});

test("a pull request of the release that is still open two hours after its last commit stops the roll-out as a red main does", async () => {
    const stuck = organization({ a: { follows: OLD, proposed: { release: NEW, at: "2026-12-25T09:59:00Z" } }, b: { follows: OLD } });
    assert.equal((await lookAt(stuck)).run, false);
    assert.match(stuck.writes()[0]!, /^POST repos\/us\/a\/issues .*pull\/7/);
    const young = organization({ a: { follows: OLD, proposed: { release: NEW, at: "2026-12-25T10:01:00Z" } }, b: { follows: OLD } });
    await lookAt(young);
    assert.deepEqual(young.writes(), []);
});

test("what the look prints, which anybody can read, names no private repository", async () => {
    const github = organization({ secret: { follows: NEW, main: ["failure"], private: true }, hidden: { follows: OLD, private: true }, open: { follows: OLD }, "site-a": { follows: OLD, resources: SITE, private: true } });
    const { lines } = await lookAt(github);
    const printed = lines.join("\n");
    assert.doesNotMatch(printed, /secret|hidden|site-a/);
    assert.match(printed, /a private repository/);
    assert.match(printed, /v9\.4\.0/);
});

test("a repository that GitHub does not answer for stops the look: half a picture decides nothing", async () => {
    const github = organization({ a: { follows: OLD }, b: { follows: OLD } });
    const broken = fakeGitHub({});
    const ask: typeof github.ask = (method, path, body) => (path === "repos/us/b/commits/main/check-suites?per_page=100" ? broken.ask(method, path, body) : github.ask(method, path, body));
    await assert.rejects(look(ask, { platform: PLATFORM, names: NAMES, now: NOW, everyUpdate: false }), /us\/b.*404/);
});

// The workflow: what the look decides is what Renovate gets.

const workflow = readFileSync(join(import.meta.dirname, "../.github/workflows/update-dependencies.yml"), "utf8");
const rules = JSON.parse(readFileSync(join(import.meta.dirname, "../inherited/dependency-updates.json"), "utf8")) as { packageRules: { groupName?: string; matchPackageNames?: string[] }[] };

test("the workflow looks every half hour, and still runs every update once a week and by hand", () => {
    assert.match(workflow, /^ {4}- cron: "17 3 \* \* 1"$/m);
    assert.match(workflow, /^ {4}- cron: "7,37 \* \* \* \*"$/m);
    assert.match(workflow, /^ {2}workflow_dispatch:$/m);
    // The look knows which of the two it is from the schedule that started the run.
    assert.match(workflow, /^ {10}EVERY_UPDATE: \$\{\{ github\.event\.schedule != '7,37 \* \* \* \*' \}\}$/m);
});

test("Renovate starts only when the look says so, with the rule that the look wrote", () => {
    const [look, renovate] = workflow.slice(workflow.indexOf("\njobs:\n")).split("\n  update:\n") as [string, string];
    assert.match(look, /^ {6}- id: stage\n(?: {8}.*\n)* {8}run: mise run update:roll-out$/m);
    assert.match(look, /^ {6}run: \$\{\{ steps\.stage\.outputs\.run \}\}\n {6}config: \$\{\{ steps\.stage\.outputs\.config \}\}$/m);
    assert.match(renovate, /^ {4}needs: stage\n {4}if: needs\.stage\.outputs\.run == 'true'$/m);
    assert.match(renovate, /^ {10}RENOVATE_CONFIG: \$\{\{ needs\.stage\.outputs\.config \}\}$/m);
    // Every repository, as before: the rule holds back one update, not a repository.
    assert.match(renovate, /RENOVATE_AUTODISCOVER: "true"/);
    assert.doesNotMatch(workflow, /AUTODISCOVER_FILTER|RENOVATE_REPOSITORIES/);
});

test("the look and Renovate are two jobs on GitHub's runner, each with its own token, and one run at a time", () => {
    // A credential is asked last, before the one step that uses it (lifecycle/credentials.test.ts): so two jobs.
    assert.equal(workflow.match(/^ {4}runs-on: \$\{\{ github\.event\.repository\.private && vars\.RUNNER_OF_PRIVATE_REPOSITORIES \|\| 'ubuntu-24\.04' \}\}$/gm)?.length, 2);
    assert.equal(workflow.match(/^ {10}identity: update-dependencies$/gm)?.length, 2);
    assert.match(workflow, /^concurrency:\n {2}group: update-dependencies$/m);
    assert.doesNotMatch(workflow, /cancel-in-progress/);
});

test("the rule of the look names the platform as the shared rules do", async () => {
    const shared = rules.packageRules.find((rule) => rule.groupName === "platform")!.matchPackageNames!;
    const { namesOfThePlatform } = await import("./roll-out.ts");
    assert.deepEqual(namesOfThePlatform(), shared);
});
