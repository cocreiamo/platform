// From "GitHub has a job" to "the VM is gone": the acceptance test of the whole chain, with a fake GitHub.
//
//   sudo node github_side.ts
//
// It runs ON the node, as root. It registers a fake GitHub (github_fake.ts, on the loopback) in the real GARM of the
// node, as an organization is registered by hand: endpoint, credentials of a GitHub App, organization, scale set.
// Then, twice: the fake assigns a job; GARM asks the provider for a VM; the VM appears; job_side.ts runs inside it;
// the fake says the job is over; the VM and its disk disappear. The first VM leaves a marker that the second must
// not find. A third VM runs beside the second, to prove that two jobs do not see each other. Each of the two pulls a
// container image of ghcr.io; the log and the files of the cache of the node then prove that the second got every
// layer from the node.
//
// At the end it takes away everything it registered. It needs no GitHub and touches none.
//
// What it does not prove is written at the top of github_fake.ts: the runner agent in the VM never gets a job.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { declared } from "./declared.ts";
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
    let fake: GitHubFake;
    let folder: string;
    const requests = new Map<string, number>();
    // What the proof about the cache of images needs from the test before it.
    const pulls: { address: string; from: number }[] = [];

    async function unregister(): Promise<void> {
        for (const scaleSet of (await garm(["scaleset", "list"], false)) ?? []) {
            if (scaleSet.name !== SCALE_SET) continue;
            await garm(["scaleset", "update", String(scaleSet.id), "--enabled=false", "--max-runners", "0"], false);
            for (const runner of (await garm(["scaleset", "runner", "list", String(scaleSet.id)], false)) ?? []) await garm(["runner", "delete", "--force-remove-runner", runner.name], false);
            for (const deadline = Date.now() + 180_000; Date.now() < deadline && ((await garm(["scaleset", "runner", "list", String(scaleSet.id)], false)) ?? []).length > 0; await sleep(3000));
            await garm(["scaleset", "delete", String(scaleSet.id)], false);
        }
        await garm(["organization", "delete", ORGANIZATION, "--endpoint", ENDPOINT], false);
        for (const credential of (await garm(["github", "credentials", "list"], false)) ?? []) if (credential.name === ENDPOINT) await garm(["github", "credentials", "delete", String(credential.id)], false);
        await garm(["github", "endpoint", "delete", ENDPOINT], false);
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

        // The same commands as the README gives to register an organization, with the fake in place of github.com.
        await garm(["github", "endpoint", "create", "--name", ENDPOINT, "--description", "The fake GitHub of the acceptance test", "--base-url", address, "--api-base-url", `${address}/api/v3`, "--upload-url", `${address}/api/uploads`]);
        await garm(["github", "credentials", "add", "--name", ENDPOINT, "--description", "The App of the fake GitHub", "--endpoint", ENDPOINT, "--auth-type", "app", "--app-id", "1001", "--app-installation-id", "2002", "--private-key-path", key]);
        await garm(["organization", "add", "--name", ORGANIZATION, "--credentials", ENDPOINT, "--random-webhook-secret"]);
        await garm(["scaleset", "add", "--org", ORGANIZATION, "--endpoint", ENDPOINT, "--provider-name", "incus", "--name", SCALE_SET, "--image", D.image, "--flavor", D.profile, "--runner-group", GROUP, "--runner-prefix", "job",
            "--min-idle-runners", "0", "--max-runners", String(D.slots), "--extra-specs", '{"disable_updates": true}', "--enabled"]);
    });

    after(async () => {
        await unregister();
        rmSync(folder, { recursive: true, force: true });
        console.log(`the fake answered ${fake.calls.length} calls; outside its contract: ${JSON.stringify([...new Set(fake.unknown)].sort())}; refused: ${JSON.stringify([...new Set(fake.refused)].sort())}`);
        await fake.stop();
    });

    /** The fake assigns a job, and GARM makes a VM for it. Gives the name once the VM has called GARM back. */
    async function jobVm(already: string[]): Promise<string> {
        const request = fake.assignJob();
        const name = await wait("GARM asked the fake for a just-in-time runner", async () => fake.runnerNames().find((each) => !already.includes(each)), 120);
        requests.set(name, request);
        await wait(`the provider made the VM ${name}`, async () => (await vms()).some((each) => each.name === name && each.status === "Running"), 300);
        // The VM reaches GARM on the one port that is open to it, and says that the agent is installed. This is the
        // real path of a real runner: without the exception in the rules of the network, GARM never hears it.
        await wait(`${name} told GARM that its runner agent is installed`, async () => ["idle", "active"].includes((await garm(["runner", "show", name], false))?.runner_status), 600);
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
        fake.completeJob(requests.get(name)!, name);
        await wait(`the VM ${name} is gone`, async () => (await vms()).every((each) => each.name !== name), 300);
        await wait(`the disk of ${name} is gone`, async () => (await volumes()).every((each) => !each.includes(name)), 60);
        await wait(`GARM forgot ${name}`, async () => {
            const shown = await garm(["runner", "show", name], false);
            return shown === null || shown === "" || String(typeof shown === "string" ? shown : JSON.stringify(shown)).toLowerCase().includes("not found");
        }, 120);
    }

    test("a job gets a fresh VM and leaves nothing", async () => {
        assert.deepEqual(await vms(), [], `the project ${PROJECT} must be empty before the test`);
        // Every address of the node but the one of the bridge, which the VM finds by itself: its default route.
        const addresses = (await run("ip", ["-4", "-o", "addr", "show", "scope", "global"])).stdout.split("\n").map((line) => line.split(/\s+/)).filter((fields) => fields[1] !== D.bridge).map((fields) => fields[3]!.split("/")[0]!);
        const hosts = addresses.flatMap((address) => ["--host-address", address]);

        const first = await jobVm([]);
        assert.equal((await vms()).find((each) => each.name === first).type, "virtual-machine");
        pulls.push({ address: await addressOf(first), from: Date.now() });
        await runJobSide(first, "--marker", "write", ...hosts);
        await finish(first);
        assert.deepEqual(await vms(), []);

        const second = await jobVm([first]);
        assert.notEqual(second, first);
        const third = await jobVm([first, second]);
        pulls.push({ address: await addressOf(second), from: Date.now() });
        await runJobSide(second, "--marker", "absent", "--other-job", await addressOf(third), ...hosts);
        await finish(second);
        await finish(third);
        assert.deepEqual(await vms(), [], "a VM is left after the jobs");
        assert.deepEqual(await volumes(), [], "a disk is left after the jobs");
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
        // What GARM asked of the fake in the test above.
        assert.deepEqual([...new Set(fake.unknown)].sort(), [], "GARM made calls that the contract of the fake does not describe");
        assert.deepEqual([...new Set(fake.refused)].sort(), [], "the fake refused calls of GARM");
        const made = new Set(fake.calls);
        for (const expected of ["POST /api/v3/app/installations/2002/access_tokens", "POST /api/v3/orgs/example-org/actions/runners/registration-token", "POST /api/v3/actions/runner-registration", "POST /_services/actions/_apis/runtime/runnerscalesets"]) assert.ok(made.has(expected), expected);
        assert.ok([...made].some((each) => each.includes("/generatejitconfig")));
    });
});
