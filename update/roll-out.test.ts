import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fakeGitHub } from "./fake-github.ts";
import { AT_A_TIME, kindOf, look, mainOf, queued, stage, turn, type Member } from "./roll-out.ts";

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

test("a canary whose run on main was cancelled proves nothing and stops nothing: its kind waits for it, and it keeps its place", () => {
    // Read as red until 2026-12-26: a run that a newer one replaced stopped the release everywhere.
    const { next, held, stopped } = stage([member("a", "unknown"), member("b", "behind"), member("site-a", "behind", { kind: "site" })]);
    assert.deepEqual(stopped, []);
    assert.deepEqual(names(next), ["site-a"]);
    assert.deepEqual(names(held), ["b"]);
    // After the canaries it is one of the five on their way, and the others go on.
    const others = ["c", "d", "e", "f", "g", "h"].map((name) => member(name, "behind"));
    assert.deepEqual(names(stage([member("a", "green"), member("b", "unknown"), ...others]).next), ["c", "d", "e", "f"]);
});

test("the places that other updates hold are not given to the release: five repositories on their way, whatever brought each there", () => {
    const behind = ["b", "c", "d", "e", "f", "g"].map((name) => member(name, "behind"));
    assert.deepEqual(names(stage([member("a", "green"), ...behind], 3).next), ["b", "c"]);
    assert.deepEqual(names(stage([member("a", "green"), member("b", "open"), ...behind.slice(1)], 3).next), ["c"]);
    assert.deepEqual(names(stage([member("a", "green"), ...behind], 5).next), []);
    assert.deepEqual(names(stage([member("a", "green"), ...behind], 7).next), []);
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
    for (const conclusion of ["failure", "timed_out", "startup_failure", "action_required"]) assert.equal(mainOf([suite("success"), suite(conclusion)], "main"), "red", conclusion);
    assert.equal(mainOf([suite("success"), suite(null)], "main"), "pending");
    assert.equal(mainOf([suite("failure"), suite(null)], "main"), "red");
    assert.equal(mainOf([], "main"), "pending");
});

test("a run that was cancelled is neither red nor green: it is said to be unknown, unless another run failed or still runs", () => {
    assert.equal(mainOf([suite("success"), suite("cancelled")], "main"), "unknown");
    assert.equal(mainOf([suite("cancelled")], "main"), "unknown");
    assert.equal(mainOf([suite("cancelled"), suite("failure")], "main"), "red");
    assert.equal(mainOf([suite("cancelled"), suite(null)], "main"), "pending");
});

test("the suites of other apps, which never end, and the runs of the merge queue on its own branch, do not count", () => {
    // Seen on 2026-12-25: the Apps of the queue and of the broker each leave a suite `queued` on every commit, and the
    // queue's run is on the same commit as main when main is moved to what the queue tested.
    const others = [{ ...suite(null, { app: "trunk-io" }), status: "queued" }, { ...suite(null, { app: "a-broker" }), status: "queued" }];
    assert.equal(mainOf([...others, suite("success")], "main"), "green");
    assert.equal(mainOf([...others, suite("success", { branch: "trunk-merge/pr-1/0a1b" })], "main"), "pending");
    assert.equal(mainOf([...others, suite("failure", { branch: "trunk-merge/pr-1/0a1b" }), suite("success")], "main"), "green");
});

// A pull request and the merge queue: what the queue wrote on it last, and how old its last commit is.

/** What the queue was seen to write on a pull request, on 2026-12-25. */
const TRUNK = {
    notAsked: "<!-- Trunk Merge -->\nMerging to `main` in this repository is managed by Trunk.\n\n<!-- Start PR Submit Checkbox -->\n- [ ] <!-- End PR Submit Checkbox -->To merge this pull request, check the box to the left or comment `/trunk merge` below.\n\nAfter your PR is submitted to the merge queue, this comment will be automatically updated with its status. If the PR fails, failure details will also be posted here",
    waiting: "⏳ Waiting to start tests on this pull request - [details](https://app.trunk.io/us/merge-queue/51b8/271).",
    testing: "🧪 Running tests on this pull request (testing on PR [#272](https://www.github.com/us/a/pull/272)) - [details](https://app.trunk.io/us/merge-queue/51b8/271).",
    failed: "❌ This pull request was removed from the merge queue because it failed tests. PR [#270](https://www.github.com/us/a/pull/270) was used for testing. See more details [here](https://app.trunk.io/us/merge-queue/51b8/269).\n|Failed Required Status|Conclusion|\n|-|-|\n|verify / Verify|[Failure](https://github.com/us/a/actions/runs/1/job/2?pr=269)|",
    cancelled: "🚫 This pull request was removed from the merge queue because it was cancelled by @somebody. See more details [here](https://app.trunk.io/us/merge-queue/51b8/12).",
};
const comment = (body: string, login = "trunk-io[bot]", at = "2026-12-25T10:00:00Z") => ({ user: { login }, body, updated_at: at });
const ASKED = comment("/trunk merge", "a-broker[bot]");
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

test("a pull request that the queue holds is waiting, however long a burst keeps it there, and is told to a person only after six hours", () => {
    // 49 minutes were seen in a burst. Until 2026-12-26 two hours in the queue stopped the release as a red main does.
    for (const held of [TRUNK.waiting, TRUNK.testing]) {
        assert.deepEqual(queued([ASKED, comment(held)], hoursAgo(0.8), NOW), { stuck: false });
        assert.deepEqual(queued([ASKED, comment(held)], hoursAgo(5.9), NOW), { stuck: false });
        assert.deepEqual(queued([ASKED, comment(held)], hoursAgo(6.1), NOW), { stuck: true, why: "the merge queue has held it for more than 6 hours" });
    }
});

test("a pull request that the queue removed is stuck at once, and one that it never took after two hours", () => {
    for (const removed of [TRUNK.failed, TRUNK.cancelled]) assert.deepEqual(queued([ASKED, comment(removed)], hoursAgo(0.1), NOW), { stuck: true, why: "the merge queue removed it" });
    // Asked in the minute it was opened, and not heard: the comment of the queue still says how to ask.
    for (const never of [[ASKED, comment(TRUNK.notAsked)], [ASKED], []]) {
        assert.deepEqual(queued(never, hoursAgo(1.9), NOW), { stuck: false });
        assert.equal(queued(never, hoursAgo(2.1), NOW).stuck, true);
    }
    assert.match(JSON.stringify(queued([], hoursAgo(2.1), NOW)), /has not taken it in more than 2 hours/);
});

test("what the queue wrote last counts, and what anybody else wrote does not", () => {
    // Removed, then asked again and taken: the queue rewrites its one comment, and a second one would be newer.
    assert.deepEqual(queued([comment(TRUNK.failed, "trunk-io[bot]", "2026-12-25T10:00:00Z"), comment(TRUNK.testing, "trunk-io[bot]", "2026-12-25T11:00:00Z")], hoursAgo(3), NOW), { stuck: false });
    assert.equal(queued([comment(TRUNK.testing, "trunk-io[bot]", "2026-12-25T10:00:00Z"), comment(TRUNK.failed, "trunk-io[bot]", "2026-12-25T11:00:00Z")], hoursAgo(3), NOW).stuck, true);
    assert.equal(queued([comment("it was removed from the merge queue, I think", "somebody")], hoursAgo(1), NOW).stuck, false);
});

// The turns of the other updates.

const LETTERS = (count: number) => Array.from({ length: count }, (_, index) => `r${String(index).padStart(2, "0")}`);
const anyone = () => true;

test("the other updates go to as many repositories as there are places, by name, and each look starts five names after the one before", () => {
    const all = LETTERS(12).toReversed();
    assert.deepEqual(turn(all, anyone, 5, 0), ["r00", "r01", "r02", "r03", "r04"]);
    assert.deepEqual(turn(all, anyone, 5, 1), ["r05", "r06", "r07", "r08", "r09"]);
    // Round the end; and when the looks have gone through every name, one name further.
    assert.deepEqual(turn(all, anyone, 5, 2), ["r10", "r11", "r00", "r01", "r02"]);
    assert.deepEqual(turn(all, anyone, 5, 3), ["r01", "r02", "r03", "r04", "r05"]);
    assert.deepEqual(turn(all, anyone, 2, 1), ["r05", "r06"]);
    assert.deepEqual(turn(all, anyone, 0, 1), []);
    assert.deepEqual(turn(all, anyone, -2, 1), []);
    assert.deepEqual(turn([], anyone, 5, 1), []);
    // A repository that has something on its way gives its turn to the next name.
    assert.deepEqual(turn(all, (name) => !["r05", "r07"].includes(name), 3, 1), ["r06", "r08", "r09"]);
    // Fewer repositories than places: all of them, at every look.
    assert.deepEqual(turn(LETTERS(3), anyone, 5, 7).toSorted(), ["r00", "r01", "r02"]);
});

test("with one place free at every look, every repository still gets its turn, however many there are", () => {
    for (const count of [1, 4, 5, 6, 10, 30, 31, 35, 100]) {
        const all = LETTERS(count);
        const first = new Set<string>();
        // Five times through the names: 31 repositories are all served in 35 looks, less than a day.
        for (let number = 0; number < count + 2 * AT_A_TIME; number++) for (const name of turn(all, anyone, 1, 1_000_000 + number)) first.add(name);
        assert.equal(first.size, count, `${count} repositories`);
    }
});

// The whole look, with GitHub answering.

interface Pull {
    /** When its last commit was made. */
    at: string;
    /** What the queue wrote on it last; nothing when it wrote nothing. */
    queue?: string;
}
interface Repository {
    private?: boolean;
    fork?: boolean;
    /** The release that main calls; undefined for a repository that does not call the platform. */
    follows?: string;
    resources?: string;
    /** How the runs on main ended; null while one runs. */
    main?: (string | null)[];
    /** When the runs on main were last heard of. */
    ended?: string;
    /** An open pull request of Renovate for the platform: the release it proposes. */
    proposed?: Pull & { release: string; branch?: string };
    /** An open pull request of Renovate for another dependency. */
    other?: Pull;
    issues?: { number: number; title: string; body: string; pull_request?: object }[];
}

const file = (text: string): [number, unknown] => [200, { content: Buffer.from(text).toString("base64") }];
const calls = (release: string) => `name: lifecycle\njobs:\n  lifecycle:\n    # uses: ${PLATFORM}/.github/workflows/lifecycle.yml@v0.0.1\n    uses: ${PLATFORM}/.github/workflows/lifecycle.yml@${release}\n`;
/** A release of an hour ago: the looks since then are fewer than the ones that tell a person. */
const RELEASED = "2026-12-25T11:00:00Z";

function organization(repositories: Record<string, Repository>, { latest = NEW, released = RELEASED } = {}) {
    const answers: Record<string, [number, unknown]> = {
        "GET installation/repositories?per_page=100&page=1": [200, { repositories: Object.entries(repositories).map(([name, each]) => ({ full_name: `us/${name}`, private: each.private ?? false, archived: false, fork: each.fork ?? false, default_branch: "main" })) }],
        [`GET repos/${PLATFORM}/releases/latest`]: [200, { tag_name: latest, published_at: released }],
    };
    for (const [name, each] of Object.entries(repositories)) {
        const at = `repos/us/${name}`;
        if (each.follows !== undefined) answers[`GET ${at}/contents/.github/workflows/lifecycle.yml?ref=main`] = file(calls(each.follows));
        if (each.resources !== undefined) answers[`GET ${at}/contents/resources.yaml?ref=main`] = file(each.resources);
        answers[`GET ${at}/commits/main/check-suites?per_page=100`] = [200, { check_suites: (each.main ?? ["success"]).map((conclusion) => ({ ...suite(conclusion), updated_at: each.ended ?? "2026-12-24T08:00:00Z" })) }];
        // Every repository has a pull request of Renovate that waits for a person since days: the queue removed it.
        const pulls: (Pull & { number: number; ref: string; sha: string })[] = [{ number: 3, ref: "renovate/typescript-6.x", sha: "c".repeat(40), at: "2026-12-20T09:00:00Z", queue: TRUNK.failed }];
        if (each.proposed) pulls.push({ number: 7, ref: each.proposed.branch ?? "renovate/platform", sha: "b".repeat(40), ...each.proposed });
        if (each.other) pulls.push({ number: 8, ref: "renovate/yaml-2.x", sha: "d".repeat(40), ...each.other });
        // One of a person too, which is nobody's to count.
        answers[`GET ${at}/pulls?state=open&per_page=100`] = [200, [{ number: 2, head: { ref: "feat/a-shop", sha: "e".repeat(40) } }, ...pulls.map(({ number, ref, sha }) => ({ number, head: { ref, sha } }))]];
        for (const pull of pulls) {
            answers[`GET ${at}/commits/${pull.sha}`] = [200, { commit: { committer: { date: pull.at } } }];
            answers[`GET ${at}/issues/${pull.number}/comments?per_page=100`] = [200, [ASKED, ...(pull.queue === undefined ? [] : [comment(pull.queue)])]];
        }
        if (each.proposed) answers[`GET ${at}/contents/.github/workflows/lifecycle.yml?ref=${"b".repeat(40)}`] = file(calls(each.proposed.release));
        answers[`GET ${at}/issues?state=open&per_page=100`] = [200, each.issues ?? []];
        answers[`POST ${at}/issues`] = [201, { number: 9 }];
        for (const issue of each.issues ?? []) answers[`PATCH ${at}/issues/${issue.number}`] = [200, {}];
    }
    return fakeGitHub(answers);
}

const NAMES = ["us/platform", "https://github.com/us/platform.git"];
const lookAt = (github: ReturnType<typeof fakeGitHub>, now = NOW) => look(github.ask, { platform: PLATFORM, names: NAMES, now });
type Config = { autodiscoverFilter: string[]; packageRules: { description: string; matchPackageNames: string[]; matchRepositories: string[]; enabled: boolean }[] };
/** The repositories that Renovate visits at this look, without their owner. */
const visitedIn = (config: string) => (JSON.parse(config) as Config).autodiscoverFilter.map((name) => name.slice(3)).toSorted();
/** Of those, the ones that the rule for Renovate holds the release back in. */
const heldIn = (config: string) => (JSON.parse(config) as Config).packageRules.flatMap((rule) => rule.matchRepositories).map((name) => name.slice(3)).toSorted();
/** A pull request that the queue took a quarter of an hour ago. */
const ON_ITS_WAY: Pull = { at: "2026-12-25T11:45:00Z", queue: TRUNK.testing };
const many = (count: number, each: Repository): Record<string, Repository> => Object.fromEntries(LETTERS(count).map((name) => [name, each]));

// The other updates: what happened on 2026-12-25 at 22:00 UTC, and what happens now.

test("a look lets Renovate into five repositories and no more, though every one of thirty-one has updates to take", async () => {
    // Started by hand that evening, Renovate went to all 31 and opened about 30 pull requests: 26 runs waited for 4 machines.
    const github = organization(many(31, { follows: NEW }));
    const { run, config, lines } = await lookAt(github);
    assert.equal(run, true);
    assert.equal(visitedIn(config).length, AT_A_TIME);
    assert.deepEqual(JSON.parse(config).packageRules, []);
    assert.deepEqual(github.writes(), []);
    assert.match(lines.join("\n"), /Renovate visits 5: 0 for the release, 5 for their other updates/);
});

test("the repositories that have something on its way keep their places: the next look visits only as many as became free", async () => {
    const quiet = many(27, { follows: NEW });
    const busy = { queued: { follows: NEW, other: ON_ITS_WAY }, "just-opened": { other: { at: "2026-12-25T11:59:00Z" } }, building: { follows: NEW, main: ["success", null] } };
    const first = await lookAt(organization({ ...quiet, ...busy }));
    assert.equal(visitedIn(first.config).length, 2);
    for (const name of Object.keys(busy)) assert.ok(!visitedIn(first.config).includes(name), `${name} has something on its way, and is visited again`);
    assert.match(first.lines.join("\n"), /of 30 repositories, 3 have something of Renovate on its way; no more than 5 at once/);
    // Five on their way: Renovate does not start, whoever asks.
    const full = await lookAt(organization({ ...quiet, ...busy, r00: { other: ON_ITS_WAY }, r01: { other: ON_ITS_WAY } }));
    assert.deepEqual([full.run, visitedIn(full.config)], [false, []]);
    assert.match(full.lines.join("\n"), /Renovate does not start: no repository has its turn/);
});

test("a pull request that the queue removed, or never took, holds no place: it waits for a person, and Renovate goes on elsewhere", async () => {
    const stale = { a: { other: { at: "2026-12-25T11:50:00Z", queue: TRUNK.failed } }, b: { other: { at: "2026-12-25T09:00:00Z", queue: TRUNK.notAsked } }, c: { other: { at: "2026-12-25T05:00:00Z", queue: TRUNK.waiting } } };
    assert.equal(visitedIn((await lookAt(organization({ ...many(10, {}), ...stale }))).config).length, AT_A_TIME);
});

test("the looks of seven hours reach every one of thirty-one repositories, five at each, and two looks in the same half hour visit the same five", async () => {
    const github = () => organization(many(31, { follows: NEW }));
    const seen = new Set<string>();
    for (let half = 0; half < 14; half++) {
        const visited = visitedIn((await lookAt(github(), new Date(NOW.getTime() + half * 30 * 60_000))).config);
        assert.equal(visited.length, AT_A_TIME);
        for (const name of visited) seen.add(name);
    }
    assert.equal(seen.size, 31);
    assert.deepEqual(visitedIn((await lookAt(github(), new Date(NOW.getTime() + 60_000))).config), visitedIn((await lookAt(github())).config));
});

test("a fork and an archived repository get no place: Renovate leaves both alone", async () => {
    const github = organization({ a: {}, forked: { fork: true }, old: {} });
    const listed = await github.ask("GET", "installation/repositories?per_page=100&page=1");
    listed.body.repositories.find((each: { full_name: string }) => each.full_name === "us/old").archived = true;
    assert.deepEqual(visitedIn((await lookAt(github)).config), ["a"]);
});

// The release.

test("the look starts Renovate with the repositories of this look and one rule: the release is turned off in those of them that wait, by name", async () => {
    const github = organization({ a: { follows: OLD }, b: { follows: OLD }, "site-a": { follows: OLD, resources: SITE, private: true }, "site-b": { follows: OLD, resources: SITE, private: true } });
    const { run, config } = await lookAt(github);
    assert.equal(run, true);
    // The canaries for the release, and the two others for their other updates.
    assert.deepEqual(visitedIn(config), ["a", "b", "site-a", "site-b"]);
    assert.deepEqual(JSON.parse(config).packageRules.map(({ description, ...rule }: { description: string }) => rule), [{ matchPackageNames: NAMES, matchRepositories: ["us/b", "us/site-b"], enabled: false }]);
    assert.deepEqual(github.writes(), []);
});

test("the release comes before the other updates: its repositories are visited first, and the rule names no repository that Renovate does not visit", async () => {
    const { config, lines } = await lookAt(organization({ ...many(12, { follows: OLD }), "site-a": { follows: OLD, resources: SITE }, alone: {} }));
    const visited = visitedIn(config);
    assert.equal(visited.length, AT_A_TIME);
    // One canary of each kind, and three more for their other updates, where the release is held back.
    assert.ok(visited.includes("r00") && visited.includes("site-a"), visited.join(" "));
    assert.equal(heldIn(config).length + (visited.includes("alone") ? 1 : 0), 3);
    for (const name of heldIn(config)) assert.ok(visited.includes(name));
    assert.match(lines.join("\n"), /Renovate visits 5: 2 for the release, 3 for their other updates/);
});

test("a repository that does not call the platform is not in the roll-out, and takes its turn for its other updates", async () => {
    const { config } = await lookAt(organization({ a: { follows: OLD }, b: { follows: OLD }, alone: {}, [PLATFORM.slice(3)]: {} }));
    assert.deepEqual(visitedIn(config), ["a", "alone", "b", "platform"]);
    assert.deepEqual(heldIn(config), ["b"]);
});

test("while the release waits for a canary Renovate still starts, for the other updates, and the release stays off where it waits", async () => {
    const waiting = { a: { follows: NEW, main: [null] }, b: { follows: OLD } };
    const { run, config } = await lookAt(organization(waiting));
    assert.equal(run, true);
    assert.deepEqual([visitedIn(config), heldIn(config)], [["b"], ["b"]]);
    const done = await lookAt(organization({ a: { follows: NEW }, b: { follows: NEW } }));
    assert.deepEqual([done.run, JSON.parse(done.config).packageRules], [true, []]);
});

test("the canary is watched on main: green there sends the release on, to the others of every kind", async () => {
    const { config, run } = await lookAt(organization({ a: { follows: NEW }, b: { follows: OLD }, c: { follows: OLD }, "site-a": { follows: NEW, resources: SITE }, "site-b": { follows: OLD, resources: SITE } }));
    assert.equal(run, true);
    assert.deepEqual(heldIn(config), []);
    assert.deepEqual(visitedIn(config), ["a", "b", "c", "site-a", "site-b"]);
});

test("an open pull request for the release is a repository on its way; one for an older release is not, and is held back until its turn", async () => {
    const at = "2026-12-25T11:30:00Z";
    const repositories = { a: { follows: NEW }, b: { follows: OLD, proposed: { release: NEW, at } }, c: { follows: OLD, proposed: { release: OLD, at: "2026-12-20T09:00:00Z", queue: TRUNK.failed } }, ...Object.fromEntries(["d", "e", "f", "g", "h"].map((name) => [name, { follows: OLD }])) };
    // b is on its way; four places are free: c, d, e, f. g and h wait, and are not visited.
    assert.deepEqual(visitedIn((await lookAt(organization(repositories))).config), ["c", "d", "e", "f"]);
    const major = { a: { follows: OLD, proposed: { release: NEW, at, branch: "renovate/major-platform" } }, b: { follows: OLD } };
    assert.deepEqual(heldIn((await lookAt(organization(major))).config), ["b"]);
});

test("the places are shared: with three repositories busy with other updates, the release goes to two", async () => {
    const busy = Object.fromEntries(["x", "y", "z"].map((name) => [name, { other: ON_ITS_WAY }]));
    const { config } = await lookAt(organization({ a: { follows: NEW }, ...Object.fromEntries(["b", "c", "d", "e"].map((name) => [name, { follows: OLD }])), ...busy }));
    assert.deepEqual(visitedIn(config), ["b", "c"]);
    assert.deepEqual(heldIn(config), []);
});

const TITLE = "A release of the platform is red here";
const issueOf = (github: ReturnType<typeof fakeGitHub>, name: string) => {
    const written = github.writes().find((each) => each.startsWith(`POST repos/us/${name}/issues `));
    assert.ok(written, `no issue was opened in us/${name}: ${github.writes().join("\n")}`);
    return JSON.parse(written.slice(`POST repos/us/${name}/issues `.length)) as { title: string; body: string };
};

test("a canary that is red on main stops the roll-out and gets one issue, in its own repository, that says what is red and how it goes on", async () => {
    const github = organization({ a: { follows: NEW, main: ["success", "failure"], private: true }, b: { follows: OLD } });
    const { config, lines } = await lookAt(github);
    // Both are visited for their other updates, b with the release off: a newer release would reach the red one this way.
    assert.deepEqual([visitedIn(config), heldIn(config)], [["a", "b"], ["b"]]);
    assert.equal(github.writes().length, 1);
    const issue = issueOf(github, "a");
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
    const { body } = issueOf(first, "a");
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

test("a pull request of the release that the queue never took in two hours stops the roll-out as a red main does", async () => {
    const stuck = organization({ a: { follows: OLD, proposed: { release: NEW, at: "2026-12-25T09:59:00Z" } }, b: { follows: OLD } });
    assert.deepEqual(heldIn((await lookAt(stuck)).config), ["b"]);
    assert.match(issueOf(stuck, "a").body, /does not merge: the merge queue has not taken it in more than 2 hours.*pull\/7/);
    const young = organization({ a: { follows: OLD, proposed: { release: NEW, at: "2026-12-25T10:01:00Z" } }, b: { follows: OLD } });
    await lookAt(young);
    assert.deepEqual(young.writes(), []);
});

test("a pull request of the release that waits in the queue for longer than two hours stops nothing and is told to nobody; one that the queue removed stops the roll-out at once", async () => {
    // The burst of 2026-12-25 kept pull requests 49 minutes in the queue; a longer one is still a queue.
    const inTheQueue = organization({ a: { follows: OLD, proposed: { release: NEW, at: "2026-12-25T08:30:00Z", queue: TRUNK.waiting } }, b: { follows: NEW }, c: { follows: OLD } });
    const waited = await lookAt(inTheQueue);
    assert.deepEqual(inTheQueue.writes(), []);
    assert.deepEqual(heldIn(waited.config), []);
    assert.ok(visitedIn(waited.config).includes("c"), "the release goes on beside a pull request that waits in the queue");

    const removed = organization({ a: { follows: OLD, proposed: { release: NEW, at: "2026-12-25T11:55:00Z", queue: TRUNK.failed } }, b: { follows: NEW }, c: { follows: OLD } });
    assert.deepEqual(heldIn((await lookAt(removed)).config), ["c"]);
    assert.match(issueOf(removed, "a").body, /does not merge: the merge queue removed it\. https:\/\/github\.com\/us\/a\/pull\/7/);
});

test("a run on main that was cancelled stops no repository and opens no issue at first; left like that for four looks, it is told in its repository", async () => {
    const cancelled = (ended: string) => organization({ a: { follows: NEW }, b: { follows: NEW, main: ["success", "cancelled"], ended }, c: { follows: OLD }, d: { follows: OLD } });
    const fresh = cancelled("2026-12-25T11:30:00Z");
    const { config, lines } = await lookAt(fresh);
    assert.deepEqual(fresh.writes(), []);
    // c and d get the release; a, which is green, its other updates. b keeps its place, and is left alone.
    assert.deepEqual([visitedIn(config), heldIn(config)], [["a", "c", "d"], []]);
    assert.doesNotMatch(lines.join("\n"), /stopped/);

    const left = cancelled("2026-12-25T09:59:00Z");
    const later = await lookAt(left);
    assert.equal(left.writes().length, 1);
    assert.match(issueOf(left, "b").body, /a run on its commit was cancelled more than 2 hours ago: https:\/\/github\.com\/us\/b\/commits\/main/);
    assert.match(issueOf(left, "b").body, /stops no other/);
    assert.deepEqual(visitedIn(later.config), ["a", "c", "d"]);
    assert.match(later.lines.join("\n"), /has a cancelled run on main, which proves nothing/);
});

test("a canary that gets no pull request, look after look, is told in its repository instead of waited for in silence, and is still asked for", async () => {
    // Until 2026-12-26 nothing noticed: the canary was next at every look, and every other repository waited behind it.
    const never = { a: { follows: OLD }, b: { follows: OLD }, "site-a": { follows: OLD, resources: SITE, private: true } };
    const early = organization(never, { released: "2026-12-25T10:01:00Z" });
    await lookAt(early);
    assert.deepEqual(early.writes(), []);

    const late = organization(never, { released: "2026-12-25T09:59:00Z" });
    const { run, config, lines } = await lookAt(late);
    assert.deepEqual(late.writes().map((each) => each.split(" ", 2).join(" ")), ["POST repos/us/a/issues", "POST repos/us/site-a/issues"]);
    assert.match(issueOf(late, "a").body, /^No pull request brings v9\.4\.0 of the platform here\. Renovate is told to open it at every look, and the last sign of v9\.4\.0 anywhere was at 2026-12-25T09:59:00Z, more than 4 looks ago\./);
    assert.match(issueOf(late, "a").body, /"Update dependencies" in us\/platform/);
    // It is not held back, and nothing stops: the look goes on telling Renovate.
    assert.equal(run, true);
    assert.deepEqual([visitedIn(config), heldIn(config)], [["a", "b", "site-a"], ["b"]]);
    assert.match(lines.join("\n"), /a private repository \(private: verify build, provide, publish-site\) is next and gets no pull request/);
    assert.doesNotMatch(lines.join("\n"), /site-a/);
});

test("a sign of the release anywhere starts the count again: a repository that is next while others move is not told at once", async () => {
    const moving = organization({ a: { follows: NEW, ended: "2026-12-25T11:40:00Z" }, b: { follows: OLD } }, { released: "2026-12-25T06:00:00Z" });
    await lookAt(moving);
    assert.deepEqual(moving.writes(), []);
    const opened = organization({ a: { follows: NEW, ended: "2026-12-25T07:00:00Z" }, b: { follows: OLD, proposed: { release: NEW, at: "2026-12-25T11:50:00Z" } }, c: { follows: OLD } }, { released: "2026-12-25T06:00:00Z" });
    await lookAt(opened);
    assert.deepEqual(opened.writes(), []);
    // The last one, which never gets its pull request while every other is green: told after four looks too.
    const last = organization({ a: { follows: NEW, ended: "2026-12-25T07:00:00Z" }, b: { follows: OLD } }, { released: "2026-12-25T06:00:00Z" });
    await lookAt(last);
    assert.match(issueOf(last, "b").body, /the last sign of v9\.4\.0 anywhere was at 2026-12-25T07:00:00Z/);
});

test("what the look prints, which anybody can read, names no private repository", async () => {
    const github = organization({ secret: { follows: NEW, main: ["failure"], private: true }, hidden: { follows: OLD, private: true }, open: { follows: OLD }, "site-a": { follows: OLD, resources: SITE, private: true }, quiet: { follows: NEW, main: ["cancelled"], ended: "2026-12-25T08:00:00Z", private: true } });
    const { lines } = await lookAt(github);
    const printed = lines.join("\n");
    assert.doesNotMatch(printed, /secret|hidden|site-a|quiet/);
    assert.match(printed, /a private repository/);
    assert.match(printed, /v9\.4\.0/);
});

test("a repository that GitHub does not answer for stops the look: half a picture decides nothing", async () => {
    const github = organization({ a: { follows: OLD }, b: { follows: OLD } });
    const broken = fakeGitHub({});
    const ask: typeof github.ask = (method, path, body) => (path === "repos/us/b/commits/main/check-suites?per_page=100" ? broken.ask(method, path, body) : github.ask(method, path, body));
    await assert.rejects(look(ask, { platform: PLATFORM, names: NAMES, now: NOW }), /us\/b.*404/);
});

// The workflow: what the look decides is what Renovate gets.

const workflow = readFileSync(join(import.meta.dirname, "../.github/workflows/update-dependencies.yml"), "utf8");
const rules = JSON.parse(readFileSync(join(import.meta.dirname, "../inherited/dependency-updates.json"), "utf8")) as { packageRules: { groupName?: string; matchPackageNames?: string[] }[] };

test("the workflow looks every half hour and when a person asks, and no run of it goes to every repository", () => {
    assert.deepEqual([...workflow.matchAll(/^ {4}- cron: "(.*)"$/gm)].map((found) => found[1]), ["7,37 * * * *"]);
    assert.match(workflow, /^ {2}workflow_dispatch:$/m);
    // A run by hand is a look like any other: nothing tells the look who started it.
    assert.doesNotMatch(workflow, /EVERY_UPDATE|github\.event\.schedule|github\.event_name/);
});

test("Renovate starts only when the look says so, with what the look wrote", () => {
    const [look, renovate] = workflow.slice(workflow.indexOf("\njobs:\n")).split("\n  update:\n") as [string, string];
    assert.match(look, /^ {6}- id: stage\n(?: {8}.*\n)* {8}run: mise run update:roll-out$/m);
    assert.match(look, /^ {6}run: \$\{\{ steps\.stage\.outputs\.run \}\}\n {6}config: \$\{\{ steps\.stage\.outputs\.config \}\}$/m);
    assert.match(renovate, /^ {4}needs: stage\n {4}if: needs\.stage\.outputs\.run == 'true'$/m);
    assert.match(renovate, /^ {10}RENOVATE_CONFIG: \$\{\{ needs\.stage\.outputs\.config \}\}$/m);
    // The repositories of the look are a filter on the ones that Renovate discovers, written by the look in that
    // one value: the workflow names no repository, and gives Renovate no second list that could disagree.
    assert.match(renovate, /RENOVATE_AUTODISCOVER: "true"/);
    assert.doesNotMatch(workflow, /RENOVATE_AUTODISCOVER_FILTER|RENOVATE_REPOSITORIES/);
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
