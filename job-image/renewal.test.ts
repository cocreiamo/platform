// `mise run job-image:renew`, with a real git that pushes to a real repository beside it, and a GitHub that the test
// plays: the runs of publish-job-image.yml, the jobs of each run, the check of the provenance and the pull request.
//
// On 2026-12-26 the line of verify.yml was renewed by hand three times, and a release was refused twice meanwhile.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { runInTest } from "../lib/run-in-test.ts";
import { IMAGE, INPUTS, lineFor, tagOf } from "./job-image.ts";
import { proofOf, renew, type Programs } from "./renewal.ts";

const OLD = `sha256:${"0".repeat(64)}`;
const NEW = `sha256:${"a".repeat(64)}`;
const LATER = new Date("2027-01-01");
const QUICK = { seconds: 2, pause: 1 };

interface Run { databaseId: number; status: string; conclusion: string; url: string; event: string; jobs: { name: string; conclusion: string }[] }

/** A clone of main whose verify.yml names an image of other files, and a GitHub that holds the runs it is given. */
function clone() {
    const origin = mkdtempSync(join(tmpdir(), "renew-origin-"));
    const folder = mkdtempSync(join(tmpdir(), "renew-clone-"));
    const inFolder = (cwd: string, ...args: string[]): string => {
        const done = runInTest("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd });
        if (done.status !== 0) throw new Error(`git ${args.join(" ")}: ${done.output}`);
        return done.stdout.trim();
    };
    const git = (...args: string[]) => inFolder(folder, ...args);
    for (const file of INPUTS.map((path) => (path === ".mise/locks" ? ".mise/locks/npm-x" : path))) {
        mkdirSync(join(folder, dirname(file)), { recursive: true });
        writeFileSync(join(folder, file), file);
    }
    mkdirSync(join(folder, ".github/workflows"), { recursive: true });
    writeFileSync(join(folder, ".github/workflows/verify.yml"), `jobs:\n  verify:\n    container:\n      ${lineFor(OLD, "inputs-0123456789abcdef")}\n`);
    inFolder(origin, "init", "--quiet", "--bare", "--initial-branch=main");
    git("init", "--quiet", "--initial-branch=main");
    git("remote", "add", "origin", origin);
    git("add", ".");
    git("commit", "--quiet", "--message=feat: an image");
    git("push", "--quiet", "origin", "main");
    const inputs = tagOf(folder);

    const github = {
        runs: [] as Run[],
        /** What publish-job-image.yml does when it is started by hand: the run it adds, newest first. */
        started: undefined as Run | undefined,
        /** How many times the list of runs is asked before an unfinished run ends. */
        lag: 1,
        provenance: 0,
        pulls: [] as { head: string; title: string; body: string }[],
        /** Something that happens while the command waits for GitHub. */
        meanwhile: () => {},
    };
    const said: string[] = [];
    const asked: string[] = [];
    const programs: Programs = {
        git: (args) => git(...args),
        gh: (args) => {
            asked.push(args.slice(0, 2).join(" "));
            const [first, second] = args;
            if (first === "run" && second === "list") {
                github.meanwhile();
                for (const run of github.runs) if (run.status !== "completed" && github.lag-- <= 0) run.status = "completed";
                return { status: 0, output: JSON.stringify(github.runs.map(({ jobs: _, ...run }) => run)) };
            }
            if (first === "api") {
                const id = Number(/actions\/runs\/(\d+)\/jobs$/.exec(second ?? "")?.[1]);
                const run = github.runs.find((each) => each.databaseId === id);
                if (run === undefined) return { status: 1, output: "HTTP 404" };
                return { status: 0, output: JSON.stringify({ jobs: run.jobs }) };
            }
            if (first === "workflow" && second === "run") {
                assert.deepEqual(args, ["workflow", "run", "publish-job-image.yml", "--ref", "main"]);
                if (github.started) github.runs.unshift(github.started);
                return { status: 0, output: "" };
            }
            if (first === "attestation") {
                assert.deepEqual(args, ["attestation", "verify", `oci://${IMAGE}@${NEW}`, "--repo", "cocreiamo/platform"]);
                return { status: github.provenance, output: github.provenance === 0 ? "" : "no attestation matched" };
            }
            if (first === "pr" && second === "create") {
                const value = (flag: string) => args[args.indexOf(flag) + 1] ?? "";
                github.pulls.push({ head: value("--head"), title: value("--title"), body: value("--body") });
                return { status: 0, output: "https://github.com/cocreiamo/platform/pull/300\n" };
            }
            throw new Error(`the test plays no \`gh ${args.join(" ")}\``);
        },
        tell: (line) => said.push(line),
    };
    /** A run of publish-job-image.yml that published `digest` for `files` and whose proof ended `proof`. */
    const published = (databaseId: number, proof: string, digest = NEW, files = inputs): Run => ({
        databaseId, status: "completed", conclusion: proof === "success" ? "success" : "failure", url: `https://github.com/cocreiamo/platform/actions/runs/${databaseId}`, event: "push",
        jobs: [{ name: "Publish", conclusion: "success" }, { name: `Prove ${digest} built from ${files} / A job in the image`, conclusion: proof }],
    });
    const verify = () => readFileSync(join(folder, ".github/workflows/verify.yml"), "utf8");
    const branches = () => inFolder(origin, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n");
    /** The command, in this clone, with a GitHub that answers at once. */
    const renewing = (today = LATER) => renew(programs, { root: folder, patience: QUICK, today });
    return { folder, git, inFolder, origin, inputs, github, programs, said, asked, published, verify, branches, renewing };
}

test("the image that a run published and proved for the files of main is written in verify.yml, on a branch of its own, with its pull request", async () => {
    const { inputs, github, renewing, published, git, branches, said } = clone();
    github.runs = [published(9, "success", NEW, "inputs-fedcba9876543210"), published(8, "success")];
    const told = await renewing();

    const branch = `chore/job-image-${inputs}`;
    assert.deepEqual(branches().sort(), [branch, "main"].sort());
    assert.equal(git("show", `origin/${branch}:.github/workflows/verify.yml`), `jobs:\n  verify:\n    container:\n      ${lineFor(NEW, inputs)}`);
    assert.equal(git("show", "--no-patch", "--format=%s", `origin/${branch}`), `chore: the jobs run in the image of ${inputs}`);
    assert.deepEqual(github.pulls.map(({ head, title }) => [head, title]), [[branch, `chore: the jobs run in the image of ${inputs}`]]);
    assert.ok((github.pulls[0]?.body ?? "").includes("https://github.com/cocreiamo/platform/actions/runs/8"), "the pull request does not name the run that proved the image");
    assert.equal(github.provenance, 0);
    assert.equal(told, `https://github.com/cocreiamo/platform/pull/300 names ${IMAGE}@${NEW}, proved by https://github.com/cocreiamo/platform/actions/runs/8: send it to the merge queue with \`mise run merge\``);
    assert.deepEqual(said, []);
});

test("a red proof writes nothing, and names the run", async () => {
    const { github, renewing, published, verify, branches, asked } = clone();
    const before = verify();
    github.runs = [published(8, "failure")];
    await assert.rejects(renewing(), /^Error: https:\/\/github\.com\/cocreiamo\/platform\/actions\/runs\/8 published sha256:a{64} for inputs-[0-9a-f]{16}, and its proof ended in failure: read that run, correct the image, and publish it again\. Nothing was written$/);
    assert.equal(verify(), before);
    assert.deepEqual(branches(), ["main"]);
    assert.ok(!asked.includes("attestation verify") && !asked.includes("pr create"), asked.join(", "));
});

test("a provenance that is not this repository's writes nothing", async () => {
    const { github, renewing, published, verify, branches } = clone();
    const before = verify();
    github.runs = [published(8, "success")];
    github.provenance = 1;
    await assert.rejects(renewing(), /^Error: The provenance of ghcr\.io\/cocreiamo\/job@sha256:a{64} is not one that cocreiamo\/platform signed: no attestation matched\. Nothing was written$/);
    assert.equal(verify(), before);
    assert.deepEqual(branches(), ["main"]);
});

test("when no run published the files of main, it starts one and waits for it to end, and an unfinished run is waited for", async () => {
    const { github, renewing, published, git, inputs, asked } = clone();
    github.runs = [published(7, "success", OLD, "inputs-0123456789abcdef")];
    github.started = { ...published(8, "success"), status: "in_progress", event: "workflow_dispatch" };
    github.lag = 2;
    await renewing();
    assert.equal(asked.filter((each) => each === "workflow run").length, 1);
    assert.ok(git("show", `origin/chore/job-image-${inputs}:.github/workflows/verify.yml`).includes(lineFor(NEW, inputs)));
});

test("a run that was started and published nothing for these files ends the command with that run", async () => {
    const { github, renewing, published, verify } = clone();
    const before = verify();
    github.started = { ...published(8, "success"), jobs: [{ name: "Publish", conclusion: "failure" }, { name: "Prove  built from  / A job in the image", conclusion: "skipped" }], conclusion: "failure" };
    await assert.rejects(renewing(), /^Error: https:\/\/github\.com\/cocreiamo\/platform\/actions\/runs\/8 was started for the files of main and proved no image of inputs-[0-9a-f]{16}: read that run, correct it, and run this again\. Nothing was written$/);
    assert.equal(verify(), before);
});

test("a checkout that is not main, or that holds a change, is refused before GitHub is asked", async () => {
    const behind = clone();
    behind.git("commit", "--quiet", "--allow-empty", "--message=chore: a commit of nobody else");
    await assert.rejects(behind.renewing(), /^Error: This checkout is at [0-9a-f]{7} and main at [0-9a-f]{7}: the line names the image of the files of main\. Run `git switch main && git pull --ff-only`, then this again$/);
    const changed = clone();
    writeFileSync(join(changed.folder, "mise.toml"), "another\n");
    await assert.rejects(changed.renewing(), /^Error: A change is not committed here \(mise\.toml\): the image would be of other files than main's\. Put it aside \(git stash\), then run this again$/);
    for (const each of [behind, changed]) assert.deepEqual(each.asked, []);
});

test("when an input changes on main while the command waits, nothing is written: the image is no longer the one of main", async () => {
    const { github, renewing, published, verify, branches, inFolder, origin } = clone();
    const before = verify();
    github.runs = [published(8, "success")];
    const other = mkdtempSync(join(tmpdir(), "renew-other-"));
    github.meanwhile = () => {
        github.meanwhile = () => {};
        inFolder(other, "clone", "--quiet", origin, ".");
        writeFileSync(join(other, "mise.lock"), "a tool moved\n");
        inFolder(other, "commit", "--quiet", "--all", "--message=chore: a tool moved");
        inFolder(other, "push", "--quiet", "origin", "main");
    };
    await assert.rejects(renewing(), /^Error: main changed mise\.lock while this ran: the image is no longer the one of main\. Run `git pull --ff-only`, then this again\. Nothing was written$/);
    assert.equal(verify(), before);
    assert.deepEqual(branches(), ["main"]);
});

test("a verify.yml that names the image of main already is left alone", async () => {
    const { folder, git, inputs, renewing, asked } = clone();
    writeFileSync(join(folder, ".github/workflows/verify.yml"), `      ${lineFor(NEW, inputs)}\n`);
    git("commit", "--quiet", "--all", "--message=chore: the image");
    git("push", "--quiet", "origin", "main");
    assert.equal(await renewing(), `verify.yml names the image of ${inputs}, the files of main, already: nothing to renew`);
    assert.deepEqual(asked, []);
});

test("sixty days before the release key of mise expires, the command says so, with what to do", async () => {
    const { inputs, folder, git, renewing, said } = clone();
    writeFileSync(join(folder, ".github/workflows/verify.yml"), `      ${lineFor(NEW, inputs)}\n`);
    git("commit", "--quiet", "--all", "--message=chore: the image");
    git("push", "--quiet", "origin", "main");
    await renewing(new Date("2027-11-02T12:00:00Z"));
    assert.deepEqual(said, []);
    await renewing(new Date("2027-11-03T12:00:00Z"));
    assert.deepEqual(said, ["The release key of mise in job-image/mise.asc expires on 2028-01-02, in 60 days: after that no image can be built. Take the key that https://mise.jdx.dev/installing-mise.html names, write it in job-image/mise.asc, and its date in MISE_KEY_EXPIRES of job-image/job-image.ts"]);
});

test("the name of the proof says which digest and which files it proved, and nothing else is read as one", () => {
    assert.deepEqual(proofOf(`Prove ${NEW} built from inputs-0123456789abcdef / A job in the image`), { digest: NEW, inputs: "inputs-0123456789abcdef" });
    for (const name of ["Publish", "Prove  built from  / A job in the image", `Prove ${NEW} built from inputs-0123 / A job in the image`]) assert.equal(proofOf(name), undefined, name);
});
