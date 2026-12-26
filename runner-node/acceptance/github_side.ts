// From "GitHub has a job" to "the VM is gone": the acceptance test of the whole chain, with a fake GitHub.
//
//   sudo node github_side.ts
//
// It runs ON the node, as root. It registers a fake GitHub (github_fake.ts, on the loopback) in the real GARM of the
// node, as an organization is registered by hand: endpoint, credentials of a GitHub App, organization, scale set.
// The scale set keeps as many VMs ready as the node declares (runner_node_idle_vms): GARM makes them before any job
// is assigned. Then, twice: the fake assigns a job and gives it to a VM that waits, as GitHub does; job_side.ts
// runs inside it; the fake says the job is over; the VM and its disk disappear, and GARM makes another VM in its
// place. The first VM leaves a marker that the second must not find. A third VM runs beside the second, to prove
// that two jobs do not see each other. Each of the two pulls a container image of ghcr.io; the log and the files of
// the cache of the node then prove that the second got every layer from the node.
//
// While it runs, the scale sets of the node keep no VM ready (scale-sets.ts, `hold`): the VMs that wait there are
// destroyed first, and made again at the end. At the end it takes away everything it registered. It needs no
// GitHub and touches none.
//
// What it does not prove is written at the top of github_fake.ts: the runner agent in the VM never gets a job.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { declare, garmRuns, hold } from "../roles/runner_node/files/scale-sets.ts";
import { declared } from "./declared.ts";
import { untilEmpty } from "./emptied.ts";
import { GitHubFake } from "./github_fake.ts";

if (process.geteuid?.() !== 0) {
    console.error("github side: run as root (sudo node github_side.ts)");
    process.exit(1);
}

const D = declared();
const ENDPOINT = "acceptance-fake";
const ORGANIZATION = "example-org";
const SCALE_SET = "acceptance-linux-x64";
const GROUP = "private-repositories";
const PROJECT = D.project as string;
// The Node that the image of a job already holds: the one of the runner agent. job_side.ts says more.
const NODE_OF_THE_JOB = "/home/runner/actions-runner/externals/node24/bin/node";
// The image that the tests pull inside a job VM, as a job pulls the image of its container: pins.yml.
const REPOSITORY = "astral-sh/uv";
const IMAGE = `ghcr.io/${REPOSITORY}:${D.test_image_tag}@${D.test_image_digest}`;
const STORE = "/var/lib/runner-node/mirror";

type Done = { code: number; stdout: string; stderr: string };

/** Runs a program WITHOUT stopping this one: the fake GitHub is in this process, and GARM calls it meanwhile. */
function run(program: string, words: string[], check = true): Promise<Done> {
    return new Promise((resolve, reject) => {
        execFile(program, words, { encoding: "utf8", timeout: 900_000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NO_COLOR: "1", TERM: "dumb" } }, (error, stdout, stderr) => {
            const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
            if (check && code !== 0) reject(new Error(`${program} ${words.join(" ")}\n${stdout}\n${stderr}`));
            else resolve({ code, stdout: stdout.trim(), stderr });
        });
    });
}

/** A command of GARM, and its answer as JSON when it is JSON. */
async function garm(words: string[], check = true): Promise<any> {
    const { stdout } = await run("garm-cli", ["--format", "json", ...words], check);
    try {
        return stdout === "" ? null : JSON.parse(stdout);
    } catch {
        return stdout;
    }
}

const vms = async (): Promise<any[]> => JSON.parse((await run("incus", ["list", "--project", PROJECT, "--format", "json"])).stdout);

/** Every dataset of ZFS that belongs to a VM of the project: its disk and its small configuration volume. */
async function volumes(): Promise<string[]> {
    const pool = JSON.parse((await run("incus", ["query", `/1.0/storage-pools/${D.pool}`])).stdout).config["zfs.pool_name"];
    return (await run("zfs", ["list", "-H", "-o", "name", "-r", `${pool}/virtual-machines`], false)).stdout.split("\n").filter((name) => name !== "" && name !== `${pool}/virtual-machines`);
}

async function wait<T>(what: string, condition: () => Promise<T | undefined | null | false>, seconds: number): Promise<T> {
    for (const deadline = Date.now() + seconds * 1000; Date.now() < deadline; await sleep(3000)) {
        const value = await condition();
        if (value) return value;
    }
    throw new Error(`after ${seconds} seconds: ${what}\nGARM: ${(await run("journalctl", ["-u", "garm", "-n", "25", "--no-pager"], false)).stdout}`);
}

describe("from a job to no VM", () => {
    let fake: GitHubFake | undefined;
    let folder: string;
    // The scale set of the test, as GARM numbers it.
    let scaleSet = "";
    // Whether the scale sets of the node were emptied of ready VMs, and must get them back.
    let held = false;
    const requests = new Map<string, number>();
    // What the proof about the cache of images needs from the test before it.
    const pulls: { address: string; from: number }[] = [];

    async function unregister(): Promise<void> {
        for (const found of (await garm(["scaleset", "list"], false)) ?? []) {
            if (found.name !== SCALE_SET) continue;
            // No VM is kept ready and none is made any more; then every runner is taken away, again and again until
            // none is left: GARM refuses to take away one that it is still making.
            await garm(["scaleset", "update", String(found.id), "--enabled=false", "--min-idle-runners", "0", "--max-runners", "0"], false);
            for (const deadline = Date.now() + 600_000; Date.now() < deadline; await sleep(3000)) {
                const runners = (await garm(["scaleset", "runner", "list", String(found.id)], false)) ?? [];
                if (!Array.isArray(runners) || runners.length === 0) break;
                for (const runner of runners) await garm(["runner", "delete", "--force-remove-runner", runner.name], false);
            }
            await garm(["scaleset", "delete", String(found.id)], false);
        }
        await garm(["organization", "delete", ORGANIZATION, "--endpoint", ENDPOINT], false);
        for (const credential of (await garm(["github", "credentials", "list"], false)) ?? []) if (credential.name === ENDPOINT) await garm(["github", "credentials", "delete", String(credential.id)], false);
        await garm(["github", "endpoint", "delete", ENDPOINT], false);
    }

    /** The VMs of the scale set of the test that wait for a job: started, and their runner agent installed. */
    async function ready(): Promise<string[]> {
        const running = new Set((await vms()).filter((each) => each.status === "Running").map((each) => each.name));
        const runners = (await garm(["scaleset", "runner", "list", scaleSet], false)) ?? [];
        return (Array.isArray(runners) ? runners : []).filter((each) => each.status === "running" && each.runner_status === "idle" && running.has(each.name)).map((each) => each.name as string);
    }

    before(async () => {
        folder = mkdtempSync(join(tmpdir(), "runner-node-github-side-"));
        const key = join(folder, "app.pem");
        // The private key of a GitHub App that does not exist, in the form GitHub gives one (PKCS#1). Made here,
        // used here, deleted at the end.
        await run("openssl", ["genrsa", "-traditional", "-out", key, "2048"]);
        const publicKey = (await run("openssl", ["rsa", "-in", key, "-pubout"])).stdout;
        const alias = JSON.parse((await run("incus", ["query", `/1.0/images/aliases/${D.image}?project=${PROJECT}`])).stdout);
        const agent = JSON.parse((await run("incus", ["query", `/1.0/images/${alias.target}?project=${PROJECT}`])).stdout).properties["runner-agent"];
        fake = new GitHubFake({ appId: 1001, installationId: 2002, organization: ORGANIZATION, appPublicKeyPem: publicKey, runnerGroup: GROUP, runnerVersion: agent });
        const address = await fake.start();
        await unregister(); // what a run that was killed may have left

        // The scale sets of the node keep VMs ready, which fill the slots: for the time of the test they keep none.
        // `hold` comes back when GARM no longer counts those VMs, and GARM destroys them after that: the project is
        // empty a little later, not at once. A VM that runs a job stays, and then the test must not start. When
        // this fails, `after` still runs and gives the scale sets their ready VMs back (unit.test.ts proves it).
        held = garmRuns();
        if (held) await hold(false);
        await untilEmpty(PROJECT, async () => (await vms()).map((each) => each.name as string), 300);

        // The same commands as the README gives to register an organization, with the fake in place of github.com.
        await garm(["github", "endpoint", "create", "--name", ENDPOINT, "--description", "The fake GitHub of the acceptance test", "--base-url", address, "--api-base-url", `${address}/api/v3`, "--upload-url", `${address}/api/uploads`]);
        await garm(["github", "credentials", "add", "--name", ENDPOINT, "--description", "The App of the fake GitHub", "--endpoint", ENDPOINT, "--auth-type", "app", "--app-id", "1001", "--app-installation-id", "2002", "--private-key-path", key]);
        await garm(["organization", "add", "--name", ORGANIZATION, "--credentials", ENDPOINT, "--random-webhook-secret"]);
        const added = await garm(["scaleset", "add", "--org", ORGANIZATION, "--endpoint", ENDPOINT, "--provider-name", "incus", "--name", SCALE_SET, "--image", D.image, "--flavor", D.profile, "--runner-group", GROUP, "--runner-prefix", "job",
            "--min-idle-runners", "0", "--max-runners", String(D.slots), "--extra-specs", '{"disable_updates": true}', "--enabled"]);
        scaleSet = String(added.id);
        // What the apply then does to a scale set that exists: it is given the ready VMs of the node. Here all of
        // them, since the scale sets of the node keep none meanwhile.
        await garm(["scaleset", "update", scaleSet, "--min-idle-runners", String(D.idle_vms), "--max-runners", String(D.slots)]);
    });

    after(async () => {
        try {
            await unregister();
        } finally {
            // The scale sets of the node get their ready VMs back, whatever happened.
            if (held) declare();
        }
        if (folder) rmSync(folder, { recursive: true, force: true });
        if (!fake) return;
        console.log(`the fake answered ${fake.calls.length} calls; outside its contract: ${JSON.stringify([...new Set(fake.unknown)].sort())}; refused: ${JSON.stringify([...new Set(fake.refused)].sort())}`);
        await fake.stop();
    });

    /**
     * The fake assigns a job and gives it to a VM that waits and that no job of the test used, as GitHub gives a job
     * to a runner that waits. When no VM is kept ready, GARM makes one for the job that was assigned. Gives the name.
     *
     * A VM waits once it has reached GARM on the one port that is open to it, and said that its agent is installed.
     * This is the real path of a real runner: without the exception in the rules of the network, GARM never hears it.
     */
    async function jobVm(used: string[]): Promise<string> {
        const request = fake!.assignJob();
        const name = await wait("a VM that no job used waits for a job", async () => (await ready()).find((each) => !used.includes(each)), 900);
        fake!.startJob(request, name);
        requests.set(name, request);
        await wait(`GARM knows that ${name} runs a job`, async () => (await garm(["runner", "show", name], false))?.runner_status === "active", 120);
        return name;
    }

    async function runJobSide(name: string, ...words: string[]): Promise<void> {
        for (const file of ["job_side.ts", "nested_guest.py"]) await run("incus", ["file", "push", "--project", PROJECT, join(import.meta.dirname, file), `${name}/tmp/${file}`, "--mode", "0644"]);
        const done = await run("incus", ["exec", "--project", PROJECT, name, "--", "sudo", "--login", "--user", "runner", "env", "NO_COLOR=1", NODE_OF_THE_JOB, "/tmp/job_side.ts",
            "--vcpus", String(D.vm_vcpus), "--memory-mib", String(D.vm_memory_mib), "--garm-port", String(D.garm_port), "--mirror-port", String(D.mirror_port), "--image", IMAGE,
            "--agent-version", D.agent_version, "--docker-version", D.docker_version, ...words], false);
        console.log(`\n--- job side, in ${name} ---\n${done.stderr}${done.stdout}`);
        assert.equal(done.code, 0, `the tests of the job side failed in ${name}`);
    }

    function addressOf(name: string): Promise<string> {
        return wait(`${name} has an address`, async () => {
            const vm = (await vms()).find((each) => each.name === name);
            // The address on the bridge of the node. Docker inside the VM has a bridge of its own, which is not it.
            const interfaces = Object.entries((vm?.state?.network ?? {}) as Record<string, { addresses: { family: string; scope: string; address: string }[] }>).filter(([device]) => device !== "lo" && !device.startsWith("docker"));
            return interfaces.flatMap(([, each]) => each.addresses).find((address) => address.family === "inet" && address.scope === "global")?.address;
        }, 120);
    }

    async function finish(name: string): Promise<void> {
        fake!.completeJob(requests.get(name)!, name);
        await wait(`the VM ${name} is gone`, async () => (await vms()).every((each) => each.name !== name), 300);
        await wait(`the disk of ${name} is gone`, async () => (await volumes()).every((each) => !each.includes(name)), 60);
        await wait(`GARM forgot ${name}`, async () => {
            const shown = await garm(["runner", "show", name], false);
            return shown === null || shown === "" || String(typeof shown === "string" ? shown : JSON.stringify(shown)).toLowerCase().includes("not found");
        }, 120);
    }

    test("the VMs that the node declares are ready before any job is assigned", async () => {
        const idle = D.idle_vms as number;
        await wait(`${idle} VMs wait for a job, and no job was assigned`, async () => (await ready()).length === idle, 900);
        // No more than were asked for: the others are made when a job is assigned.
        assert.equal((await vms()).length, idle);
        assert.equal(fake!.runnerNames().length, idle, "GARM asked the fake for a runner that it did not start, or started one that it did not ask for");
    });

    test("a job gets a fresh VM and leaves nothing", async () => {
        // Every address of the node but the one of the bridge, which the VM finds by itself: its default route.
        const addresses = (await run("ip", ["-4", "-o", "addr", "show", "scope", "global"])).stdout.split("\n").map((line) => line.split(/\s+/)).filter((fields) => fields[1] !== D.bridge).map((fields) => fields[3]!.split("/")[0]!);
        const hosts = addresses.flatMap((address) => ["--host-address", address]);

        const first = await jobVm([]);
        assert.equal((await vms()).find((each) => each.name === first).type, "virtual-machine");
        pulls.push({ address: await addressOf(first), from: Date.now() });
        await runJobSide(first, "--marker", "write", ...hosts);
        await finish(first);
        // The VM served one job and is gone. GARM puts another in its place, and never that one again.
        await wait("as many VMs wait as before the job, and the one that served is not among them", async () => {
            const waiting = await ready();
            return waiting.length === D.idle_vms && !waiting.includes(first);
        }, 900);

        const second = await jobVm([first]);
        assert.notEqual(second, first);
        const third = await jobVm([first, second]);
        pulls.push({ address: await addressOf(second), from: Date.now() });
        await runJobSide(second, "--marker", "absent", "--other-job", await addressOf(third), ...hosts);
        await finish(second);
        await finish(third);
        // What is in the project now are VMs that wait, or that GARM is making: none of the three that served.
        assert.deepEqual((await vms()).map((each) => each.name).filter((name) => [first, second, third].includes(name)), [], "a VM is left after its job");
        assert.deepEqual((await volumes()).filter((volume) => [first, second, third].some((name) => volume.includes(name))), [], "a disk is left after its job");
    });

    test("the second job got every layer of its image from the node", async () => {
        // The proof is the log of the cache and its files. The cache answered both VMs for the same layers; each of
        // those layers is a file of the cache, whole, that was written before the second VM asked. So the second VM
        // was given the copy of the node. (That Docker asks the cache at all is not a setting we could only hope
        // for: a VM that did not ask would leave no line here, and this test would fail.)
        assert.equal(pulls.length, 2, "the test before did not run its two jobs");
        const log = (await run("journalctl", ["--unit", "runner-node-mirror.service", "--output", "cat", "--no-pager", "--since", `@${Math.floor(pulls[0]!.from / 1000)}`])).stdout;
        // What the cache answered to one VM: the layers it asked for, and of those the ones it was given whole (200).
        // The first VM is not always given all: on a slow line Docker gives up on a large layer before the cache has
        // it from the registry (seen on 2026-12-25, at 100 kB a second), and the cache keeps fetching it all the same.
        const answered = (address: string, status: string): Map<string, number> => new Map([...log.matchAll(/^(\S+) - - \[[^\]]+\] "GET \/v2\/(\S+)\/blobs\/sha256:([0-9a-f]{64})\S* HTTP\/[\d.]+" (\d{3}) (\d+)/gm)]
            .filter((line) => line[1] === address && line[2] === REPOSITORY && new RegExp(`^${status}$`).test(line[4]!)).map((line) => [line[3]!, Number(line[5])]));
        const [first, second] = [answered(pulls[0]!.address, "\\d{3}"), answered(pulls[1]!.address, "200")];
        assert.ok(first.size >= 2, `the first job asked the cache for ${first.size} layers of ${IMAGE}: Docker in the VM did not ask the node\n${log.slice(-2000)}`);
        assert.deepEqual([...second.keys()].sort(), [...first.keys()].sort(), "the cache did not give the second job every layer that the first asked it for");
        for (const [digest, bytes] of second) {
            const file = statSync(`${STORE}/docker/registry/v2/blobs/sha256/${digest.slice(0, 2)}/${digest}/data`);
            assert.equal(file.size, bytes, `the layer ${digest} of the cache is not the size that the second job was given`);
            assert.ok(file.mtimeMs < pulls[1]!.from, `the layer ${digest} was fetched again for the second job`);
        }
        console.log(`the cache of the node gave ${second.size} layers, ${[...second.values()].reduce((sum, each) => sum + each, 0)} bytes, to each of the two jobs; the second got files that the first had left there`);
    });

    test("GARM made no call outside the contract", () => {
        // What GARM asked of the fake in the tests above.
        assert.deepEqual([...new Set(fake!.unknown)].sort(), [], "GARM made calls that the contract of the fake does not describe");
        assert.deepEqual([...new Set(fake!.refused)].sort(), [], "the fake refused calls of GARM");
        const made = new Set(fake!.calls);
        for (const expected of ["POST /api/v3/app/installations/2002/access_tokens", "POST /api/v3/orgs/example-org/actions/runners/registration-token", "POST /api/v3/actions/runner-registration", "POST /_services/actions/_apis/runtime/runnerscalesets"]) assert.ok(made.has(expected), expected);
        assert.ok([...made].some((each) => each.includes("/generatejitconfig")));
    });

    test("when the scale set is taken away, no VM and no disk is left", async () => {
        // The VMs that waited go with the scale set: nothing of an organization stays on the node after it.
        await unregister();
        assert.deepEqual((await vms()).map((each) => each.name), [], "a VM is left");
        assert.deepEqual(await volumes(), [], "a disk is left");
    });
});
