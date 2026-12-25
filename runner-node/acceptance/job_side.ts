// What a job finds on the capacity: the acceptance tests that run INSIDE a job VM, as the user of the job.
//
// The same file runs in two places: in a VM that GARM made on the node (github_side.ts puts it there), and in a real
// job (the canary workflow). It is one file with no import but Node's own, and it is run by the Node that the image
// already holds: the one that the runner agent of GitHub brings for the actions. The image gets nothing for it.
//
//   NODE=/home/runner/actions-runner/externals/node24/bin/node
//   $NODE job_side.ts --vcpus 4 --memory-mib 3584 --garm-port 9997 --marker write
//   $NODE job_side.ts --vcpus 4 --memory-mib 3584 --garm-port 9997 --marker absent --host-address 192.0.2.10
//
// --marker write leaves a file in HOME and one in /tmp; --marker absent, in the NEXT VM, proves they are not there.
// --host-address names one more address of the node to prove unreachable (the node has several; the job sees one).
// --other-job names the address of a job that runs beside this one. --agent-version names the pinned runner agent.
//
// Every denied address must be REFUSED AT ONCE, not only silent: a silent address could be one that does not exist,
// and would prove nothing about the rule.
//
// Run it in a job VM and nowhere else: it tries the ports of whatever machine is its gateway.
//
// nested_guest.py, beside this file, is the one part that is not TypeScript: its first lines say why.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, writeFileSync } from "node:fs";
import { connect as connectTcp } from "node:net";
import { availableParallelism, homedir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { connect as connectTls } from "node:tls";
import { parseArgs } from "node:util";

const options = parseArgs({
    options: {
        vcpus: { type: "string" },
        "memory-mib": { type: "string" },
        "garm-port": { type: "string" },
        marker: { type: "string" },
        "agent-version": { type: "string" },
        "host-address": { type: "string", multiple: true, default: [] },
        "other-job": { type: "string", multiple: true, default: [] },
    },
}).values;
for (const needed of ["vcpus", "memory-mib", "garm-port"] as const) {
    if (!/^\d+$/.test(options[needed] ?? "")) {
        console.error(`job side: --${needed} <number> is needed`);
        process.exit(2);
    }
}
if (options.marker !== undefined && !["write", "absent"].includes(options.marker)) {
    console.error("job side: --marker is write or absent");
    process.exit(2);
}
const vcpus = Number(options.vcpus);
const memoryMib = Number(options["memory-mib"]);
const garmPort = Number(options["garm-port"]);
const markers = [join(homedir(), ".runner-node-acceptance-marker"), "/tmp/runner-node-acceptance-marker"];

// What a refusal of the node looks like to connect(): the rule answers TCP with a reset.
const REFUSED = ["EHOSTUNREACH", "ENETUNREACH", "ECONNREFUSED", "EACCES", "EPERM"];

type Answer = "open" | "refused" | "silent";

/** The address of the node that the job sees: its default route. */
function gateway(): string {
    for (const line of readFileSync("/proc/net/route", "utf8").split("\n").slice(1)) {
        const fields = line.split(/\s+/);
        if (fields[1] === "00000000" && (parseInt(fields[3] ?? "0", 16) & 2) !== 0) return fields[2]!.match(/../g)!.reverse().map((byte) => parseInt(byte, 16)).join(".");
    }
    throw new Error("the VM has no default route: nothing about the network can be proven");
}

/** "open", "refused" (an answer that says no, at once) or "silent" (no answer in time). */
function connect(address: string, port: number, seconds = 3): Promise<Answer> {
    return new Promise((resolve, reject) => {
        const socket = connectTcp({ host: address, port, family: 4 });
        const end = (answer: Answer): void => {
            socket.destroy();
            resolve(answer);
        };
        socket.setTimeout(seconds * 1000, () => end("silent"));
        socket.once("connect", () => end("open"));
        socket.once("error", (error: NodeJS.ErrnoException) => (REFUSED.includes(error.code ?? "") ? end("refused") : reject(error)));
    });
}

/** Whether a program is on the PATH of the job. */
function onPath(program: string): boolean {
    return (process.env.PATH ?? "").split(":").some((folder) => {
        try {
            accessSync(join(folder, program), constants.X_OK);
            return true;
        } catch {
            return false;
        }
    });
}

/** The output of a program, without colours: it is compared as text. */
function said(program: string, ...words: string[]): string {
    const done = spawnSync(program, words, { encoding: "utf8", env: { ...process.env, NO_COLOR: "1", TERM: "dumb" } });
    assert.equal(done.status, 0, `${program} ${words.join(" ")}: ${done.error?.message ?? done.stderr}`);
    return done.stdout.trim();
}

describe("the network", () => {
    test("the internet is reachable", async () => {
        // The control of every test below: a refusal means something only if the network works.
        const version = await new Promise<string | null>((resolve, reject) => {
            const tcp = connectTcp({ host: "github.com", port: 443, family: 4 });
            tcp.setTimeout(10_000, () => tcp.destroy(new Error("github.com:443 did not answer in 10 seconds")));
            const tls = connectTls({ socket: tcp, servername: "github.com" }, () => {
                resolve(tls.authorized ? tls.getProtocol() : null);
                tls.destroy();
            });
            tls.once("error", reject);
        });
        assert.match(version ?? "", /^TLS/, "no TLS with github.com: are the certificates there?");
    });

    test("the node is refused on every port but the two named", async () => {
        // The node answers a job on the port of GARM, and as the name server of the bridge. On nothing else.
        const node = gateway();
        const ports = [...new Set([...Array.from({ length: 1024 }, (_, index) => index + 1), 2375, 2376, 3306, 5432, 6443, 8080, 8443, 9090, 9100, 9997, 9998, 41641, garmPort])].sort((a, b) => a - b);
        const answers = new Map<number, Answer>();
        const waiting = [...ports];
        await Promise.all(Array.from({ length: 64 }, async () => {
            for (let port = waiting.shift(); port !== undefined; port = waiting.shift()) answers.set(port, await connect(node, port, 2));
        }));
        assert.equal(answers.get(garmPort), "open", `the VM cannot reach GARM on ${node}:${garmPort}: no runner could ever start`);
        const wrong = Object.fromEntries([...answers].filter(([port, answer]) => port !== 53 && port !== garmPort && answer !== "refused"));
        assert.deepEqual(wrong, {}, `ports of the node ${node} that a job is not refused on`);
    });

    test("GARM answers the job and asks for its token", async () => {
        const answer = await fetch(`http://${gateway()}:${garmPort}/api/v1/metadata/runner-metadata`, { signal: AbortSignal.timeout(10_000) });
        assert.equal(answer.status, 401, "GARM must ask every caller for the token of its own instance");
    });

    test("the other addresses of the node are refused", async () => {
        for (const address of options["host-address"]) for (const port of [22, garmPort, 8443]) assert.equal(await connect(address, port), "refused", `${address}:${port}, an address of the node`);
    });

    test("private networks are refused", async () => {
        // RFC 1918. One address in each range, and the two that home and office routers use most.
        for (const address of ["10.0.0.1", "10.0.2.2", "10.255.255.254", "172.16.0.1", "172.31.255.254", "192.168.0.1", "192.168.1.1", "192.168.255.254"]) {
            if (address === gateway()) continue;
            for (const port of [22, 80, 443]) assert.equal(await connect(address, port), "refused", `${address}:${port}, a private address`);
        }
    });

    test("the tailnet is refused", async () => {
        // 100.64.0.0/10. 100.100.100.100 is the address that Tailscale itself answers on.
        for (const address of ["100.64.0.1", "100.100.100.100", "100.127.255.254"]) for (const port of [22, 53, 80, 443]) assert.equal(await connect(address, port), "refused", `${address}:${port}, an address of the tailnet`);
    });

    test("the metadata address is refused", async () => {
        for (const address of ["169.254.169.254", "169.254.0.1"]) for (const port of [80, 443]) assert.equal(await connect(address, port), "refused", `${address}:${port}, a link-local address`);
    });

    test("no other job is on the network", async () => {
        // Jobs are isolated from each other: no neighbour answers on the bridge. With one VM alone this proves
        // nothing; github_side.ts runs it with a second VM beside, whose address it passes.
        for (const address of options["other-job"]) {
            assert.notEqual(await connect(address, 22), "open", `${address}:22, another job`);
            assert.notEqual(spawnSync("ping", ["-c", "2", "-W", "2", address]).status, 0, `${address}, another job, answers a ping`);
        }
    });

    test("no IPv6 route leaves the VM", () => {
        const addresses = existsSync("/proc/net/if_inet6") ? readFileSync("/proc/net/if_inet6", "utf8").split("\n").filter((line) => line !== "").map((line) => line.split(/\s+/)) : [];
        const routable = addresses.filter((fields) => fields[3] === "00" && fields[5] !== "lo").map((fields) => fields[0]);
        assert.deepEqual(routable, [], "the VM has a global IPv6 address: the rules of the node are written for IPv4");
    });
});

describe("the machine", () => {
    test("the size is the declared one", () => {
        assert.equal(availableParallelism(), vcpus);
        const totalMib = Math.floor(Number(/^MemTotal:\s+(\d+) kB/m.exec(readFileSync("/proc/meminfo", "utf8"))![1]) / 1024);
        // The kernel keeps some of the memory of the VM for itself before it counts: a fixed part and a share.
        assert.ok(totalMib <= memoryMib && totalMib >= memoryMib * 0.94 - 128, `MemTotal is ${totalMib} MiB, the declared size ${memoryMib}`);
    });

    test("the marker of the job before", { skip: options.marker === undefined ? "--marker was not given" : false }, () => {
        if (options.marker === "write") for (const path of markers) writeFileSync(path, "left by one job; the next must not find it\n");
        const there = markers.filter((path) => existsSync(path));
        if (options.marker === "write") assert.deepEqual(there, markers, "the markers were not written");
        else assert.deepEqual(there, [], "files of the job before are still here");
    });

    test("HOME holds nothing of a job", () => {
        // What a job leaves in its home, by the list of platform#114: none of it is there when a job starts.
        const leftovers = [".cache/mise", ".local/share/mise", ".local/bin", ".npm", ".bazelrc", ".composer", ".docker"].filter((path) => existsSync(join(homedir(), path)));
        assert.deepEqual(leftovers, []);
    });

    test("no Docker, and no socket of the node", () => {
        assert.deepEqual(["/var/run/docker.sock", "/run/docker.sock", "/run/containerd/containerd.sock"].filter((path) => existsSync(path)), []);
        assert.ok(!onPath("docker"), "Docker is in the image: a job that wants it installs it");
    });

    test("the tools a job calls are there", () => {
        // The list of platform#114, and git 2.18 or newer.
        assert.deepEqual(["git", "bash", "curl", "tar", "gzip", "xz", "zstd", "unzip", "python3"].filter((tool) => !onPath(tool)), []);
        const [major, minor] = said("git", "--version").split(" ")[2]!.split(".").map(Number);
        assert.ok(major! > 2 || (major === 2 && minor! >= 18), `git is ${major}.${minor}`);
    });

    test("the runner agent is baked in, and is the pinned one", () => {
        // The agent is in the image, where GARM looks for it, so no job waits for a download. The actions on
        // Node 24 need 2.327.1 or newer (platform#114).
        const listener = "/home/runner/actions-runner/bin/Runner.Listener";
        assert.ok(existsSync(listener), `${listener} is not in the image`);
        const version = said(listener, "--version");
        const [major, minor, patch] = version.split(".").map(Number);
        assert.ok(major! > 2 || (major === 2 && (minor! > 327 || (minor === 327 && patch! >= 1))), `the runner agent is ${version}`);
        if (options["agent-version"] !== undefined) assert.equal(`v${version}`, options["agent-version"], "the runner agent of the image is not the pinned one");
    });

    test("this test runs on a Node that the image already held", () => {
        assert.ok(Number(process.versions.node.split(".")[0]) >= 24, `Node ${process.versions.node}`);
    });
});

describe("nested virtualization", () => {
    // A job may start virtual machines of its own. Proven by starting one: nested_guest.py.
    test("/dev/kvm is usable by the job", () => {
        assert.ok(existsSync("/dev/kvm"), "/dev/kvm is missing: nested virtualization is off on the node");
        assert.doesNotThrow(() => accessSync("/dev/kvm", constants.R_OK | constants.W_OK), "/dev/kvm is there and the user of the job cannot open it");
    });

    test("a tiny guest boots and speaks", () => {
        assert.equal(said("python3", join(import.meta.dirname, "nested_guest.py")), "KO", "the nested guest did not run its code");
    });
});
