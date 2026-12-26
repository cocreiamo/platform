// The image of a job, read as it is written: no test here starts Docker. What the files promise is held here; that
// the image builds, and that a job in it downloads no tool of the platform, is proven by a build and by
// prove-job-image.yml, which this file cannot do.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { runInTest } from "../lib/run-in-test.ts";
import { added, digestOf, IMAGE, imageOf, inputFiles, INPUTS, installed, lineFor, MISE_KEY_EXPIRES, OF_THE_MACHINE, packages, READ_THE_LIST, READ_THE_VERSION, tagOf } from "./job-image.ts";
import { proofOf } from "./renewal.ts";

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const dockerfile = read("job-image/Dockerfile");
/** The instructions of the Dockerfile, each on one line: comments away, a line that ends in `\` joined to the next. */
const instructions = dockerfile.split("\n").filter((line) => !line.startsWith("#")).join("\n").replace(/\\\n\s*/g, "").split("\n").filter((line) => line.trim() !== "");
const starting = (word: string) => instructions.filter((line) => line.startsWith(`${word} `));
const argument = (name: string) => new RegExp(`^ARG ${name}=(\\S+)$`).exec(starting("ARG").find((line) => line.startsWith(`ARG ${name}=`)) ?? "")?.[1];

interface Workflow { on: { push?: { branches?: string[]; paths?: string[] }; workflow_dispatch?: { inputs?: Record<string, unknown> }; workflow_call?: { inputs?: Record<string, unknown> } }; permissions: unknown; jobs: Record<string, { name?: string; needs?: string; outputs?: Record<string, string>; if?: string; uses?: string; with?: Record<string, unknown>; container?: unknown; permissions?: Record<string, string>; steps?: { id?: string; uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, unknown> }[] }> }
const workflow = (name: string) => parse(read(`.github/workflows/${name}`)) as Workflow;

test("the list names each package once, with its reason, and a line that is neither is refused", () => {
    const listed = packages(read("job-image/packages"));
    assert.ok(listed.length > 10, "job-image/packages names almost nothing");
    for (const known of ["bash", "ca-certificates", "git", "tar", "zstd"]) assert.ok(listed.some(({ name }) => name === known), `${known} is not in job-image/packages`);
    assert.throws(() => packages("git\n"), /job-image\/packages, line 1: "git" names no package with its reason: write `<package>: <why a job needs it of the image>`/);
    assert.throws(() => packages("git:\n"), /line 1/);
    assert.throws(() => packages("git: the checkout\ngit: again\n"), /job-image\/packages names git twice/);
    assert.deepEqual(packages("# a comment\n\ngit: the checkout\n"), [{ name: "git", why: "the checkout" }]);
});

test("the Dockerfile installs the packages of the list, read from the file, and names none itself", () => {
    const installs = instructions.filter((line) => /\bapt(-get)? /.test(line));
    assert.equal(installs.length, 1, "one RUN installs the packages");
    const [install] = installs as [string];
    assert.ok(install.includes("--mount=type=bind,source=job-image/packages,target=/tmp/packages"), "the RUN that installs does not read job-image/packages");
    assert.ok(install.includes(`apt-get install --yes --no-install-recommends $(${READ_THE_LIST} /tmp/packages)`), `the packages are not the ones of the list: write \`apt-get install --yes --no-install-recommends $(${READ_THE_LIST} /tmp/packages)\``);
    assert.equal([...install.matchAll(/apt-get install/g)].length, 1, "a second `apt-get install` names packages that the list does not");
});

test("the image brings the python3 that a command written in Python starts with, and the git that Copybara asks for", () => {
    // Both were of the machine of a runner, and commands lean on them: inherited/README.md promises the first to a
    // repository that offers commands, and the Copybara of lib/copybara.ts starts `git init --ref-format=files`,
    // which the git of Ubuntu 24.04 (2.43) refuses. So git comes from the PPA of its maintainers, as on a runner of GitHub.
    const listed = packages(read("job-image/packages"));
    for (const { program, args } of OF_THE_MACHINE) {
        assert.ok(listed.some(({ name }) => name === program), `job-image/prove.ts starts ${program}, which job-image/packages does not name`);
        assert.ok(args.length > 0, `${program} is started with nothing to do`);
    }
    assert.deepEqual(OF_THE_MACHINE.map(({ program, args }) => [program, ...args.slice(0, 3)]), [["python3", "-c", "import json, subprocess"], ["git", "init", "--quiet", "--ref-format=files"]]);
    assert.doesNotMatch(read("job-image/packages"), /^# Not here:.*python3/m, "job-image/packages says that python3 is not in the image");

    const [install] = instructions.filter((line) => /\bapt(-get)? /.test(line)) as [string];
    assert.ok(install.includes("--mount=type=bind,source=job-image/git-core.asc,target=/tmp/git-core.asc"), "the RUN that installs does not read the key of the PPA of git");
    const source = /printf '([^']*)' > \/etc\/apt\/sources\.list\.d\/git-core\.sources/.exec(install)?.[1];
    assert.equal(source, "Types: deb\\nURIs: https://ppa.launchpadcontent.net/git-core/ppa/ubuntu\\nSuites: noble\\nComponents: main\\nSigned-By: /tmp/git-core.asc\\n", "apt is not told where the git of its maintainers is, nor which key signs it");
    assert.ok(install.indexOf("git-core.sources") < install.indexOf("apt-get update"), "apt reads its sources before the PPA is one of them");
    // Like the snapshot: the image keeps no source that a later `apt-get` in a job would read without its date.
    assert.match(install, /rm -rf [^&]*\/etc\/apt\/sources\.list\.d\/git-core\.sources/, "the source of the PPA stays in the image");
    assert.equal([...dockerfile.matchAll(/ppa\.launchpadcontent\.net\/(\S+?)\/ubuntu/g)].map((found) => found[1]).join(), "git-core/ppa", "another PPA than the one of git");
    assert.match(read("job-image/git-core.asc"), /^-----BEGIN PGP PUBLIC KEY BLOCK-----\n[\s\S]+\n-----END PGP PUBLIC KEY BLOCK-----\n$/);
});

test("the base is named by its digest, and the packages come from a snapshot of one date", () => {
    assert.equal(starting("FROM").length, 1);
    assert.match(starting("FROM")[0]!, /^FROM ubuntu:24\.04@sha256:[a-f0-9]{64}$/);
    assert.match(argument("SNAPSHOT") ?? "", /^\d{8}T\d{6}Z$/, "ARG SNAPSHOT is a date of snapshot.ubuntu.com, such as 20261220T000000Z");
    assert.ok(instructions.some((line) => line.includes('APT::Snapshot "%s"') && line.includes('"$SNAPSHOT"')), "apt is not told to read the snapshot of that date");
});

test("mise is the version that the jobs install, read from the action that installs it, and checked against the checksums its release signs", () => {
    // One version of mise, in one file: Renovate moves it there, and the image follows in the same pull request.
    const action = parse(read(".github/actions/mise/action.yml")) as { runs: { steps: { with: { version: string } }[] } };
    const version = action.runs.steps[0]!.with.version;
    assert.match(version, /^\d{4}\.\d+\.\d+$/);
    assert.equal(runInTest("sh", ["-c", `${READ_THE_VERSION} .github/actions/mise/action.yml`], { cwd: root }).stdout, `${version}\n`, `the Dockerfile does not find the version of mise in .github/actions/mise/action.yml: keep it as \`version: ${version}\` on a line of its own`);
    assert.doesNotMatch(dockerfile, /MISE_VERSION|MISE_SHA256|\b20\d\d\.\d+\.\d+\b/, "job-image/Dockerfile names a version of mise, or its checksum: the version is the one of .github/actions/mise/action.yml, and its checksum is read from its release");
    assert.deepEqual(starting("ADD"), [], "ADD downloads before anything is checked: the RUN that installs mise downloads it and checks it");

    const installs = instructions.filter((line) => line.includes("/usr/local/bin/mise"));
    assert.equal(installs.length, 1, "one RUN installs mise");
    const [install] = installs as [string];
    for (const [file, target] of [[".github/actions/mise/action.yml", "/tmp/mise-action.yml"], ["job-image/mise.asc", "/tmp/mise.asc"]]) {
        assert.ok(install.includes(`--mount=type=bind,source=${file},target=${target}`), `the RUN that installs mise does not read ${file}`);
    }
    assert.ok(install.includes(`version=$(${READ_THE_VERSION} /tmp/mise-action.yml)`), "the version of mise is not the one of the action");
    // gpgv writes only what the signature covers: the checksum is taken from that, never from the file as it came.
    assert.ok(install.includes("gpgv --keyring /tmp/mise.gpg --output /tmp/SHASUMS256.txt"), "SHASUMS256.asc of the release is not checked against the key of mise");
    assert.ok(install.includes(String.raw`grep -x "[0-9a-f]\{64\}  ./mise-v$version-linux-x64" /tmp/SHASUMS256.txt | sed 's|./mise-v.*|/usr/local/bin/mise|' | sha256sum --check --strict`), "the file of mise is not checked against its line of the signed checksums");
    assert.ok(install.indexOf("sha256sum --check") < install.indexOf("chmod 755 /usr/local/bin/mise"), "mise can run before it is checked");
    assert.ok(instructions.indexOf(install) < instructions.findIndex((line) => /\bmise install\b/.test(line)), "the tools are installed before mise is checked");

    // The key that mise names for its releases (https://mise.jdx.dev/installing-mise.html), as keys.openpgp.org serves it.
    const key = read("job-image/mise.asc");
    assert.match(key, /^-----BEGIN PGP PUBLIC KEY BLOCK-----\n[\s\S]+\n-----END PGP PUBLIC KEY BLOCK-----\n$/);
    assert.ok(key.includes("Comment: 2485 3EC9 F655 CE80 B48E  6C3A 8B81 C9D1 7413 A06D\n"), "job-image/mise.asc is not the release key of mise");
});

test("every tool of mise.lock is installed, from the lock alone, in a folder that a job finds", () => {
    const installs = instructions.filter((line) => /\bmise install\b/.test(line));
    assert.equal(installs.length, 1, "one RUN installs the tools");
    const [install] = installs as [string];
    // No tool is named: mise installs every tool of the mise.toml it is given, so a new tool is in the image on its first day.
    assert.match(install, /MISE_LOCKED=1 mise install --cd \/platform(?: &&|$)/, "write `MISE_LOCKED=1 mise install --cd /platform`, with no tool after it");
    for (const file of ["mise.toml", "mise.lock", ".mise/locks"]) assert.ok(install.includes(`--mount=type=bind,source=${file},target=/platform/${file}`), `the RUN that installs the tools does not read ${file}`);
    assert.deepEqual(starting("ENV"), ["ENV MISE_DATA_DIR=/opt/mise"]);
    // The lock names nothing that mise.toml does not ask for: check:tools holds the two equal. Here: the lock has tools.
    assert.ok([...read("mise.lock").matchAll(/^\[\[tools\.(.+)\]\]$/gm)].length > 5, "mise.lock names almost no tool");
});

test("the image holds no file of the repository, no secret, and its user is root", () => {
    assert.deepEqual(starting("COPY"), [], "COPY puts a file of the repository in the image: read it with `RUN --mount=type=bind` instead");
    // A job container of GitHub Actions is started by the runner, which mounts the workspace of another user: README.md says why root.
    assert.deepEqual(starting("USER"), []);
    assert.doesNotMatch(dockerfile, /type=secret|TOKEN|PASSWORD|_KEY\b/);
    assert.deepEqual(instructions.map((line) => line.split(" ")[0]).filter((word) => !["FROM", "ARG", "RUN", "ADD", "ENV", "LABEL"].includes(word!)), []);
});

test("what the Dockerfile reads, what starts the workflow and what the tag is made of are the same files", () => {
    const mounted = [...dockerfile.matchAll(/--mount=type=bind,source=([^,\s]+),/g)].map((found) => found[1]!).sort();
    assert.deepEqual(["job-image/Dockerfile", ...mounted].sort(), [...INPUTS].sort());
    const publish = workflow("publish-job-image.yml");
    assert.deepEqual(publish.on.push?.branches, ["main"]);
    assert.deepEqual(publish.on.push?.paths, INPUTS.map((path) => (path === ".mise/locks" ? ".mise/locks/**" : path)));
    assert.ok(inputFiles(root).some((file) => file.startsWith(".mise/locks/pipx-reuse/")), "the files of .mise/locks are not read");
});

test("the tag is the content of the inputs: another content, another tag", () => {
    const repository = mkdtempSync(join(tmpdir(), "job-image-"));
    for (const file of INPUTS.map((path) => (path === ".mise/locks" ? ".mise/locks/npm-x" : path))) {
        mkdirSync(join(repository, dirname(file)), { recursive: true });
        writeFileSync(join(repository, file), file);
    }
    const first = tagOf(repository);
    assert.match(first, /^inputs-[a-f0-9]{16}$/);
    assert.equal(tagOf(repository), first);
    writeFileSync(join(repository, ".mise/locks/npm-x"), "another");
    assert.notEqual(tagOf(repository), first);
});

test("the workflow that publishes has the four permissions it needs, gives the token to the step that pushes alone, and runs on main", () => {
    const publish = workflow("publish-job-image.yml");
    assert.deepEqual(publish.permissions, {});
    assert.deepEqual(Object.keys(publish.jobs), ["publish", "prove"]);
    const job = publish.jobs.publish!;
    assert.deepEqual(job.permissions, { contents: "read", packages: "write", "id-token": "write", attestations: "write" });
    assert.equal(job.if, "github.ref == 'refs/heads/main'");
    const steps = job.steps!;
    const withToken = steps.filter((step) => /github\.token|secrets\./.test(JSON.stringify(step)));
    assert.deepEqual(withToken.map((step) => step.run), ["mise run job-image:publish"]);
    assert.ok(steps.findIndex((step) => step.run === "mise run job-image:build") < steps.indexOf(withToken[0]!), "the image is built before the token is given");
    const attest = steps.at(-1)!;
    assert.match(attest.uses ?? "", /^actions\/attest-build-provenance@[a-f0-9]{40}$/);
    assert.deepEqual(attest.with, { "subject-name": IMAGE, "subject-digest": "${{ steps.publish.outputs.digest }}", "push-to-registry": true });
});

test("the run that publishes proves what it pushed, in a job of its own with no credential, and names the proof by its digest and its files", () => {
    // job-image:renew reads the name of that job, and writes the line of verify.yml only when it ended green.
    const { publish, prove } = workflow("publish-job-image.yml").jobs;
    assert.ok(publish && prove);
    assert.deepEqual(publish.outputs, { digest: "${{ steps.publish.outputs.digest }}", inputs: "${{ steps.publish.outputs.inputs }}" });
    assert.equal(prove.needs, "publish");
    assert.equal(prove.uses, "$/.github/workflows/prove-job-image-in.yml");
    assert.deepEqual(prove.with, { digest: "${{ needs.publish.outputs.digest }}" });
    assert.deepEqual(prove.permissions, { contents: "read" });
    const digest = `sha256:${"b".repeat(64)}`;
    // GitHub shows the job of a called workflow as the name of the caller, then the name of the job it calls.
    const shown = `${(prove.name ?? "").replace("${{ needs.publish.outputs.digest }}", digest).replace("${{ needs.publish.outputs.inputs }}", "inputs-0123456789abcdef")} / ${workflow("prove-job-image-in.yml").jobs.prove?.name ?? ""}`;
    assert.deepEqual(proofOf(shown), { digest, inputs: "inputs-0123456789abcdef" });
});

test("the digest of what was pushed is asked until the registry shows it, for a time that has an end", async () => {
    // On 2026-12-26 the registry answered "not found" for a tag a second after its push had ended, and the run failed.
    const digest = `sha256:${"c".repeat(64)}`;
    const answers = ["", "", `${digest}\n`];
    assert.equal(await digestOf("ghcr.io/cocreiamo/job:inputs-0123456789abcdef", () => answers.shift() ?? "", { seconds: 2, pause: 1 }), digest);
    await assert.rejects(digestOf("ghcr.io/cocreiamo/job:inputs-0123456789abcdef", () => "", { seconds: 0.05, pause: 5 }), /^Error: After 0\.05 seconds the registry still shows no digest for ghcr\.io\/cocreiamo\/job:inputs-0123456789abcdef, which was pushed: run the workflow again$/);
});

test("the date that the release key of mise expires is the one of the key, and the page says it", () => {
    // `gpg --show-keys job-image/mise.asc` says "[expires: 2028-01-02]"; job-image:renew warns sixty days before it.
    assert.equal(MISE_KEY_EXPIRES, "2028-01-02");
    assert.ok(read("job-image/README.md").includes(`expires on ${MISE_KEY_EXPIRES}`), "job-image/README.md names another date of expiry of the key of mise");
});

test("the proof runs a job in the image by the digest it is given", () => {
    const inside = workflow("prove-job-image-in.yml");
    assert.deepEqual(Object.keys(inside.on.workflow_call?.inputs ?? {}), ["digest"]);
    assert.deepEqual(inside.jobs.prove!.container, { image: `${IMAGE}@\${{ inputs.digest }}` });
    assert.deepEqual(inside.jobs.prove!.permissions, { contents: "read" });
    const byHand = workflow("prove-job-image.yml");
    assert.deepEqual(Object.keys(byHand.on.workflow_dispatch?.inputs ?? {}), ["digest"]);
    assert.deepEqual(Object.values(byHand.jobs).map((job) => [job.uses, job.with]), [["$/.github/workflows/prove-job-image-in.yml", { digest: "${{ inputs.digest }}" }]]);
});

test("verify.yml runs the commands of a project in the image, by one digest, and no other workflow names the image", () => {
    // Both runners proved the image on 2026-12-25: a runner of GitHub, and the runner of an organization from a
    // private repository. The other jobs that run commands follow, each when it was seen to run there.
    const named = readdirSync(join(root, ".github/workflows")).flatMap((name) => Object.entries(workflow(name).jobs)
        .filter(([, job]) => job.container !== undefined && name !== "prove-job-image-in.yml").map(([id, job]) => [`${name}:${id}`, (job.container as { image: string }).image]));
    assert.deepEqual(named.map(([job]) => job), ["verify.yml:verify"]);
    for (const [job, image] of named) assert.match(image!, new RegExp(`^${IMAGE}@sha256:[0-9a-f]{64}$`), `${job} names the image by something that can move`);
    // Beside the digest, the files that built that image: release/asked.ts refuses a release whose files are others.
    // They are not compared here: a pull request that moves a tool cannot name an image that only main builds.
    const { builtFrom } = imageOf(root);
    assert.match(builtFrom ?? "", /^inputs-[0-9a-f]{16}$/, "verify.yml does not say which files built the image it names");
    assert.ok(read(".github/workflows/verify.yml").includes(`      ${lineFor((named[0]?.[1] ?? "").slice(IMAGE.length + 1), builtFrom ?? "")}\n`), "the line of verify.yml is not the one that publish-job-image.yml prints");
    // In a container `github.action_path`, `github.workspace` and `runner.temp` hold the paths outside it, so the
    // actions that this job uses read the variables of the runner when a step runs.
    for (const action of ["cache/action.yml", "verify/built-files/action.yml"]) {
        assert.doesNotMatch(readFileSync(join(root, action), "utf8").replace(/^ *#.*$/gm, ""), /github\.action_path|github\.workspace|runner\.temp/, `${action} reads a path that is wrong in a container`);
    }
    // The image brings mise: the job installs the tools of the project with it, and no action installs another mise.
    assert.ok(!JSON.stringify(workflow("verify.yml").jobs.verify).includes(".github/actions/mise"), "the job in the image installs mise again");
});

test("Renovate finds the Dockerfile by itself, so it follows the digest of the base", () => {
    // The pattern of Renovate's `dockerfile` manager: https://docs.renovatebot.com/modules/manager/dockerfile/
    assert.match("job-image/Dockerfile", /(^|\/|\.)([Dd]ocker|[Cc]ontainer)file$/);
    const { ignorePaths } = JSON.parse(read("renovate.json")) as { ignorePaths: string[] };
    assert.ok(!ignorePaths.some((path) => path.startsWith("job-image")), "renovate.json ignores job-image");
});

test("what a job installed is told by the folders of the tools, a name that points to another apart", () => {
    const data = mkdtempSync(join(tmpdir(), "mise-data-"));
    assert.throws(() => installed(data), /holds no tool: this job is not in the image of a job/);
    mkdirSync(join(data, "installs/node/26.1.0"), { recursive: true });
    symlinkSync("26.1.0", join(data, "installs/node/26"));
    // The file that mise keeps beside the folders, seen in the image on 2026-12-25: it is no tool.
    writeFileSync(join(data, "installs/.mise-installs.toml"), "");
    const before = installed(data);
    assert.deepEqual(before, ["node/26.1.0"]);
    mkdirSync(join(data, "installs/gitleaks/8.30.1"), { recursive: true });
    assert.deepEqual(added(before, installed(data)), ["gitleaks/8.30.1"]);
    assert.deepEqual(added(before, before), []);
});

test("the page beside the Dockerfile says what the image is, and names it", () => {
    const readme = read("job-image/README.md");
    assert.ok(readme.startsWith("# The image of a job\n"));
    assert.ok(readme.includes(`\`${IMAGE}\``));
    for (const { program } of OF_THE_MACHINE) assert.ok(readme.includes(`\`${program}\``), `the README does not say that the image brings ${program}`);
});
