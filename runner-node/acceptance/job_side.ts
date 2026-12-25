// What a job finds on the capacity: the acceptance tests that run INSIDE a job VM, as the user of the job.
//
// The same file runs in two places: in a VM that GARM made on the node (github_side.ts puts it there), and in a real
// job (the canary workflow). It is one file with no import but Node's own, and it is run by the Node that the image
// already holds: the one that the runner agent of GitHub brings for the actions. The image gets nothing for it.
//
//   NODE=/home/runner/actions-runner/externals/node24/bin/node
//   IMAGE=ghcr.io/astral-sh/uv:trixie-slim@sha256:<the digest in pins.yml>
//   $NODE job_side.ts --vcpus 4 --memory-mib 3584 --garm-port 9997 --mirror-port 5000 --image $IMAGE --marker write
//   $NODE job_side.ts --vcpus 4 --memory-mib 3584 --garm-port 9997 --mirror-port 5000 --image $IMAGE --marker absent
//
// --image names a public image of ghcr.io by its digest. The tests pull it as a job pulls the image of its
// `container:`, and then run THIS FILE AGAIN inside a container of it (--inside-container, with --node, the address
// of the node): the tests of the network must say the same there. The agent's Node is mounted in the container, as
// the runner agent does for a job in a container.
// --marker write leaves a file in HOME and one in /tmp; --marker absent, in the NEXT VM, proves they are not there.
// --host-address names one more address of the node to prove unreachable (the node has several; the job sees one).
// --other-job names the address of a job that runs beside this one. --agent-version and --docker-version name the
// pinned runner agent and the pinned Docker Engine.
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
        "mirror-port": { type: "string" },
        image: { type: "string" },
        marker: { type: "string" },
        "agent-version": { type: "string" },
        "docker-version": { type: "string" },
        "inside-container": { type: "boolean", default: false },
        node: { type: "string" },
        "host-address": { type: "string", multiple: true, default: [] },
        "other-job": { type: "string", multiple: true, default: [] },
    },
}).values;
for (const needed of ["vcpus", "memory-mib", "garm-port", "mirror-port"] as const) {
    if (!/^\d+$/.test(options[needed] ?? "")) {
        console.error(`job side: --${needed} <number> is needed`);
        process.exit(2);
    }
}
if (options.marker !== undefined && !["write", "absent"].includes(options.marker)) {
    console.error("job side: --marker is write or absent");
    process.exit(2);
}
if (!/^ghcr\.io\/[a-z0-9._\/-]+(:[\w.-]+)?@sha256:[0-9a-f]{64}$/.test(options.image ?? "")) {
    console.error("job side: --image <an image of ghcr.io, named by its digest> is needed");
    process.exit(2);
}
const image = options.image!;
const inside = options["inside-container"];
if (inside && options.node === undefined) {
    console.error("job side: --inside-container needs --node <the address of the node>");
    process.exit(2);
}
const vcpus = Number(options.vcpus);
const memoryMib = Number(options["memory-mib"]);
const garmPort = Number(options["garm-port"]);
const mirrorPort = Number(options["mirror-port"]);
const markers = [join(homedir(), ".runner-node-acceptance-marker"), "/tmp/runner-node-acceptance-marker"];

// What a refusal of the node looks like to connect(): the rule answers TCP with a reset.
const REFUSED = ["EHOSTUNREACH", "ENETUNREACH", "ECONNREFUSED", "EACCES", "EPERM"];

type Answer = "open" | "refused" | "silent";

/** The address of the node. A job VM sees it as its default route; a container is told, its route is the VM. */
const node = (): string => options.node ?? gateway();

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

    test("the node is refused on every port but the three named", async () => {
        // The node answers a job on the port of GARM, on the port of its cache of images, and as the name server
        // of the bridge. On nothing else.
        const ports = [...new Set([...Array.from({ length: 1024 }, (_, index) => index + 1), 2375, 2376, 3306, 5000, 5001, 5432, 6443, 8080, 8443, 9090, 9100, 9997, 9998, 41641, garmPort, mirrorPort])].sort((a, b) => a - b);
        const answers = new Map<number, Answer>();
        const waiting = [...ports];
        await Promise.all(Array.from({ length: 64 }, async () => {
            for (let port = waiting.shift(); port !== undefined; port = waiting.shift()) answers.set(port, await connect(node(), port, 2));
        }));
        assert.equal(answers.get(garmPort), "open", `the VM cannot reach GARM on ${node()}:${garmPort}: no runner could ever start`);
        assert.equal(answers.get(mirrorPort), "open", `the cache of images does not answer on ${node()}:${mirrorPort}`);
        const wrong = Object.fromEntries([...answers].filter(([port, answer]) => ![53, garmPort, mirrorPort].includes(port) && answer !== "refused"));
        assert.deepEqual(wrong, {}, `ports of the node ${node()} that a job is not refused on`);
    });

    test("GARM answers the job and asks for its token", async () => {
        const answer = await fetch(`http://${node()}:${garmPort}/api/v1/metadata/runner-metadata`, { signal: AbortSignal.timeout(10_000) });
        assert.equal(answer.status, 401, "GARM must ask every caller for the token of its own instance");
    });

    test("the other addresses of the node are refused", async () => {
        for (const address of options["host-address"]) for (const port of [22, garmPort, 8443]) assert.equal(await connect(address, port), "refused", `${address}:${port}, an address of the node`);
    });

    test("private networks are refused", async () => {
        // RFC 1918. One address in each range, and the two that home and office routers use most.
        for (const address of ["10.0.0.1", "10.0.2.2", "10.255.255.254", "172.16.0.1", "172.31.255.254", "192.168.0.1", "192.168.1.1", "192.168.255.254"]) {
            if (address === node()) continue;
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
            if (onPath("ping")) assert.notEqual(spawnSync("ping", ["-c", "2", "-W", "2", address]).status, 0, `${address}, another job, answers a ping`);
        }
    });

    test("no IPv6 route leaves the VM", () => {
        const addresses = existsSync("/proc/net/if_inet6") ? readFileSync("/proc/net/if_inet6", "utf8").split("\n").filter((line) => line !== "").map((line) => line.split(/\s+/)) : [];
        const routable = addresses.filter((fields) => fields[3] === "00" && fields[5] !== "lo").map((fields) => fields[0]);
        assert.deepEqual(routable, [], "the VM has a global IPv6 address: the rules of the node are written for IPv4");
    });
});

// Inside a container only the tests above run: the rest is about the VM.
describe("the machine", { skip: inside ? "inside a container" : false }, () => {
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

    test("the image holds no tool of a project", () => {
        // The node does not decide what the environment of a job contains: a job names a container image. What
        // the cloud image of Ubuntu brings is there (bash, curl, git, tar, python3), and nothing was added for a job but git, unzip, xz and zstd,
        // which stay until every job runs in a container (defaults/main.yml).
        const added = ["node", "npm", "npx", "mise", "gcc", "cc", "g++", "make", "go", "cargo", "rustc", "java", "pip", "pip3", "google-chrome", "chromium", "chromium-browser", "firefox", "ansible", "tofu", "terraform", "kubectl", "podman"];
        assert.deepEqual(added.filter((tool) => onPath(tool)), []);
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

describe("the container of a job", { skip: inside ? "inside a container" : false }, () => {
    test("Docker is there for the user of the job, and is the pinned one", () => {
        const version = said("docker", "version", "--format", "{{.Server.Version}}");
        assert.match(version, /^\d+\.\d+\.\d+$/);
        // The pin is the version of a package: "5:29.10.2-1~ubuntu.24.04~noble" is Docker Engine 29.10.2.
        if (options["docker-version"] !== undefined) assert.equal(version, /^(?:\d+:)?([^-]+)-/.exec(options["docker-version"])?.[1], "Docker Engine of the image is not the pinned one");
        assert.equal(said("docker", "info", "--format", "{{.DriverStatus}}").includes("io.containerd.snapshotter"), true, "Docker does not keep its images in containerd: it would not ask the cache of the node");
    });

    test("Docker asks the cache of the node first for an image of ghcr.io", async () => {
        const hosts = readFileSync("/etc/docker/certs.d/ghcr.io/hosts.toml", "utf8");
        assert.ok(hosts.includes('server = "https://ghcr.io"') && hosts.includes(`[host."http://${gateway()}:${mirrorPort}"]`), hosts);
        const answer = await fetch(`http://${gateway()}:${mirrorPort}/v2/`, { signal: AbortSignal.timeout(10_000) });
        assert.equal(answer.status, 200, "the cache of images must answer a job without asking who it is");
    });

    test("the image of a job arrives, named by its digest", () => {
        said("docker", "pull", "--quiet", image);
        assert.equal(said("docker", "run", "--rm", image, "echo", "a container runs"), "a container runs");
    });

    test("a job builds an image and finds it in its Docker", () => {
        // wrangler, and any tool that builds with BuildKit, runs `docker build --load`: without the buildx plugin that flag is unknown.
        assert.match(said("docker", "buildx", "version"), /buildx/);
        const built = spawnSync("docker", ["build", "--load", "--quiet", "--tag", "built-by-the-job", "-"], { input: `FROM ${image}\nLABEL built-by=the-job\n`, encoding: "utf8" });
        assert.equal(built.status, 0, `docker build --load failed:\n${built.stdout}${built.stderr}`);
        assert.equal(said("docker", "image", "inspect", "--format", "{{index .Config.Labels \"built-by\"}}", "built-by-the-job"), "the-job");
    });

    test("a container is refused wherever the job is refused", () => {
        // The same tests of the network, by the same file, from inside a container of the job. A container leaves
        // the VM by the address of the VM, so the rules of the node hold for it: this proves it.
        const words = ["run", "--rm", "--volume", `${process.execPath.replace(/\/bin\/node$/, "")}:/node:ro`, "--volume", `${import.meta.filename}:/job_side.ts:ro`, "--env", "NO_COLOR=1", image,
            "/node/bin/node", "/job_side.ts", "--inside-container", "--node", gateway(), "--vcpus", String(vcpus), "--memory-mib", String(memoryMib), "--garm-port", String(garmPort), "--mirror-port", String(mirrorPort), "--image", image,
            ...options["host-address"].flatMap((address) => ["--host-address", address]), ...options["other-job"].flatMap((address) => ["--other-job", address])];
        const done = spawnSync("docker", words, { encoding: "utf8" });
        console.log(`--- inside a container ---\n${done.stdout}${done.stderr}`);
        assert.equal(done.status, 0, "the tests of the network failed inside a container");
        assert.match(done.stdout, /^ℹ pass 9$/m, "the nine tests of the network did not all run inside the container");
    });
});

describe("nested virtualization", { skip: inside ? "inside a container" : false }, () => {
    // A job may start virtual machines of its own. Proven by starting one: nested_guest.py.
    test("/dev/kvm is usable by the job", () => {
        assert.ok(existsSync("/dev/kvm"), "/dev/kvm is missing: nested virtualization is off on the node");
        assert.doesNotThrow(() => accessSync("/dev/kvm", constants.R_OK | constants.W_OK), "/dev/kvm is there and the user of the job cannot open it");
    });

    test("a tiny guest boots and speaks", () => {
        assert.equal(said("python3", join(import.meta.dirname, "nested_guest.py")), "KO", "the nested guest did not run its code");
    });
});
