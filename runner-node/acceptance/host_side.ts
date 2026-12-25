// What the node must be after the apply: the acceptance tests that run ON the node, as root.
//
//   sudo node host_side.ts
//
// They read what was declared (the defaults of the role, the pins, and the overrides of the admin if there are any)
// and compare it with what the node is. They change nothing but one thing, which they take away again: empty VMs,
// never started, to prove that one more than the slots is refused. For that moment they take the slots that are
// free: a VM that GARM wanted to make just then is made a little later. One test asks GitHub which runner agents exist.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { describe, test } from "node:test";
import { type Runner, type ScaleSet, waits, wanted } from "../roles/runner_node/files/scale-sets.ts";
import { declared } from "./declared.ts";
import { type AgentRelease, agentDaysBehind, agentTooOld, poolBytes } from "./rules.ts";

if (process.geteuid?.() !== 0) {
    console.error("host side: run as root (sudo node host_side.ts)");
    process.exit(1);
}

const D = declared();
const cache = "/var/cache/runner-node";

/** The output of a program, without colours: it is compared as text. */
function run(program: string, ...words: string[]): string {
    const done = spawnSync(program, words, { encoding: "utf8", env: { ...process.env, NO_COLOR: "1", TERM: "dumb" }, maxBuffer: 64 * 1024 * 1024 });
    if (done.error) throw done.error;
    assert.equal(done.status, 0, `${program} ${words.join(" ")}: ${done.stderr}`);
    return done.stdout.trim();
}

/** The same, for a program whose answer is its output whatever its exit code: `systemctl is-active`. */
function answer(program: string, ...words: string[]): string {
    return (spawnSync(program, words, { encoding: "utf8", env: { ...process.env, NO_COLOR: "1", TERM: "dumb" } }).stdout ?? "").trim();
}

const incus = (path: string): any => JSON.parse(run("incus", "query", path));
const sha256 = (data: Buffer): string => createHash("sha256").update(data).digest("hex");
const owner = (path: string): string => run("stat", "--format", "%U:%G %a", path);

/** The image of a job, as Incus holds it. */
function image(): any {
    const alias = incus(`/1.0/images/aliases/${D.image}?project=${D.project}`);
    return incus(`/1.0/images/${alias.target}?project=${D.project}`);
}

/** The four packages of Docker Engine as the cache names them, each with its pin. The name has no epoch. */
function dockerPackages(): [string, string][] {
    const file = (name: string, version: string): string => `${name}_${version.replace(/^\d+:/, "")}_amd64.deb`;
    return [[file("containerd.io", D.containerd_version), D.containerd_sha256], [file("docker-ce-cli", D.docker_version), D.docker_cli_sha256], [file("docker-ce", D.docker_version), D.docker_sha256], [file("docker-buildx-plugin", D.buildx_version), D.buildx_sha256]];
}

describe("every program is the pinned one", () => {
    /** The archive in the cache is the pinned file, and the installed program is, byte for byte, the one inside it. */
    function sameAsPinned(archive: string, pin: string, member: string, installed: string): void {
        assert.equal(sha256(readFileSync(`${cache}/${archive}`)), pin, `${archive} is not the pinned archive`);
        const inside = spawnSync("tar", ["--extract", "--to-stdout", "--file", `${cache}/${archive}`, member], { maxBuffer: 1024 ** 3 });
        assert.equal(inside.status, 0, `${member} is not in ${archive}`);
        assert.equal(sha256(readFileSync(installed)), sha256(inside.stdout), `${installed} is not the ${member} of ${archive}`);
    }

    test("GARM is the pinned one", () => sameAsPinned(`garm-${D.garm_version}.tgz`, D.garm_sha256, "garm", "/usr/local/bin/garm"));
    test("the CLI of GARM is the pinned one", () => sameAsPinned(`garm-cli-${D.garm_version}.tgz`, D.garm_cli_sha256, "garm-cli", "/usr/local/bin/garm-cli"));
    test("the provider is the pinned one", () => sameAsPinned(`garm-provider-incus-${D.provider_version}.tgz`, D.provider_sha256, "garm-provider-incus", "/opt/garm/providers.d/garm-provider-incus"));
    test("the running GARM says the pinned version", () => assert.ok(run("garm-cli", "controller", "show").includes(D.garm_version)));

    test("Node is the pinned one, and it runs this test", () => {
        const folder = `node-v${D.node_version}-linux-x64`;
        sameAsPinned(`${folder}.tar.xz`, D.node_sha256, `${folder}/bin/node`, "/usr/local/bin/node");
        assert.equal(process.version, `v${D.node_version}`);
        assert.equal(realpathSync(process.execPath), `/opt/runner-node/${folder}/bin/node`, "these tests run on another Node than the one of the node");
    });

    test("the registry that keeps the images of ghcr.io is the pinned one", () => sameAsPinned(`registry-${D.registry_version}.tar.gz`, D.registry_sha256, "registry", "/usr/local/bin/registry"));

    test("the packages of Docker Engine are the pinned files", () => {
        for (const [file, pin] of dockerPackages()) assert.equal(sha256(readFileSync(`${cache}/${file}`)), pin, `${file} is not the pinned package`);
    });

    test("the runner agent and the base of the image are the pinned files", () => {
        const agent = `actions-runner-linux-x64-${String(D.agent_version).replace(/^v/, "")}.tar.gz`;
        assert.equal(sha256(readFileSync(`${cache}/${agent}`)), D.agent_sha256, `${agent} is not the pinned archive`);
        const base = `ubuntu-24.04-server-cloudimg-amd64-${D.image_base_serial}.img`;
        assert.equal(sha256(readFileSync(`${cache}/${base}`)), D.image_base_sha256, `${base} is not the pinned image`);
    });

    test("the image of a job was made from the pinned agent, the pinned base and the pinned Docker", () => {
        const made = image().properties;
        assert.deepEqual({ agent: `v${made["runner-agent"]}`, base: made["base-serial"], docker: made.docker }, { agent: D.agent_version, base: D.image_base_serial, docker: D.docker_version });
        // The image was built from the declaration that the node holds now, with the address of its cache inside.
        assert.equal(made.declared, createHash("sha1").update(readFileSync("/etc/runner-node/image.json")).digest("hex"), "the image was built from another /etc/runner-node/image.json");
    });

    test("nothing is in the cache that no pin names", () => {
        const pinned = ["garm-", "garm-cli-", "garm-provider-incus-"].map((name, index) => `${name}${index < 2 ? D.garm_version : D.provider_version}.tgz`)
            .concat(`node-v${D.node_version}-linux-x64.tar.xz`, `actions-runner-linux-x64-${String(D.agent_version).replace(/^v/, "")}.tar.gz`, `ubuntu-24.04-server-cloudimg-amd64-${D.image_base_serial}.img`,
                `registry-${D.registry_version}.tar.gz`, ...dockerPackages().map(([file]) => file));
        assert.deepEqual(run("ls", cache).split("\n").sort(), pinned.sort());
    });

    test("the pinned runner agent is not too far behind the newest", async () => {
        // GitHub gives no job to an agent 63 days after a newer one. This fails three weeks before, with one line.
        const asked = await fetch("https://api.github.com/repos/actions/runner/releases?per_page=30", { headers: { Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(60_000) });
        assert.equal(asked.status, 200, `GitHub did not list the releases of the runner agent: ${asked.status}. Nothing is known about the age of the pinned one`);
        const behind = agentDaysBehind(await asked.json() as AgentRelease[], D.agent_version, new Date());
        assert.ok(behind <= D.agent_max_days_behind, agentTooOld(D.agent_version, behind, D.agent_max_days_behind));
    });
});

describe("the services", () => {
    test("GARM runs as its own user", () => {
        assert.equal(answer("systemctl", "is-active", "garm.service"), "active");
        assert.equal(answer("systemctl", "is-enabled", "garm.service"), "enabled");
        const pid = run("systemctl", "show", "--property=MainPID", "--value", "garm.service");
        assert.equal(run("stat", "--format", "%U", `/proc/${pid}`), "garm");
    });

    test("Incus, the rules of the network and the weekly build of the image are up", () => {
        assert.equal(answer("systemctl", "is-active", "incus.service"), "active");
        // Ubuntu starts Incus by its socket, and GARM asks for it at every start of the machine.
        for (const unit of ["incus.socket", "runner-node-firewall.service", "runner-node-image.timer"]) {
            assert.equal(answer("systemctl", "is-active", unit), "active", unit);
            assert.equal(answer("systemctl", "is-enabled", unit), "enabled", unit);
        }
        // No VM without the rules: Incus requires the unit that loads them.
        assert.ok(run("systemctl", "show", "--property=Requires", "--value", "incus.service").includes("runner-node-firewall.service"));
    });

    test("no timer applies a release: the one timer of the node builds the image", () => {
        const timers = run("systemctl", "list-unit-files", "--type=timer", "--no-legend", "--plain", "runner-node-*").split("\n").filter((line) => line !== "").map((line) => line.split(/\s+/)[0]);
        assert.deepEqual(timers, ["runner-node-image.timer"]);
    });

    test("the cache of images runs as its own user, on the bridge and nowhere else", async () => {
        assert.equal(answer("systemctl", "is-active", "runner-node-mirror.service"), "active");
        assert.equal(answer("systemctl", "is-enabled", "runner-node-mirror.service"), "enabled");
        const pid = run("systemctl", "show", "--property=MainPID", "--value", "runner-node-mirror.service");
        assert.equal(run("stat", "--format", "%U", `/proc/${pid}`), "runner-node-mirror");
        const listening = run("ss", "-Hltnp").split("\n").filter((line) => line.includes('"registry"')).map((line) => line.split(/\s+/)[3]);
        assert.deepEqual(listening, [`${D.bridge_address}:${D.mirror_port}`]);
        const asked = await fetch(`http://${D.bridge_address}:${D.mirror_port}/v2/`, { signal: AbortSignal.timeout(10_000) });
        assert.equal(asked.status, 200);
    });

    test("the cache mirrors ghcr.io, holds no credential, and deletes what is old", () => {
        const config = readFileSync("/etc/runner-node/mirror.yml", "utf8");
        assert.ok(config.includes("remoteurl: https://ghcr.io"));
        assert.ok(config.includes(`ttl: ${D.mirror_keep_hours}h`), "the registry must delete what it fetched long ago");
        assert.match(config, /delete:\n\s+enabled: true/, "without this the registry deletes nothing");
        assert.doesNotMatch(config, /username|password|token/i);
    });

    test("the cache lives in the storage of the jobs, with a limit", () => {
        // Not on the root filesystem, which keeps only what the storage left it.
        assert.equal(run("findmnt", "--noheadings", "--output", "SOURCE,FSTYPE", "/var/lib/runner-node/mirror"), `${D.pool}/mirror zfs`);
        assert.equal(run("zfs", "get", "-Hp", "-o", "value", "quota", `${D.pool}/mirror`), String(D.mirror_quota_gib * 1024 ** 3));
        assert.equal(run("stat", "--format", "%U", "/var/lib/runner-node/mirror"), "runner-node-mirror");
    });

    test("GARM answers on the bridge and nowhere else, and asks for a login", async () => {
        const listening = run("ss", "-Hltnp").split("\n").filter((line) => line.includes('"garm"')).map((line) => line.split(/\s+/)[3]);
        assert.deepEqual(listening, [`${D.bridge_address}:${D.garm_port}`]);
        const refused = await fetch(`http://${D.bridge_address}:${D.garm_port}/api/v1/controller-info`, { signal: AbortSignal.timeout(10_000) });
        assert.equal(refused.status, 401, "GARM must ask for a login");
        const controller = run("garm-cli", "controller", "show");
        assert.ok(controller.includes(`http://${D.bridge_address}:${D.garm_port}/api/v1/metadata`));
        assert.ok(controller.includes(`http://${D.bridge_address}:${D.garm_port}/api/v1/callbacks`));
    });

    test("the secrets are files of root alone", () => {
        assert.equal(statSync(D.secrets_dir).mode & 0o777, 0o700);
        for (const name of ["database-passphrase", "jwt-secret", "admin-password"]) assert.equal(owner(`${D.secrets_dir}/${name}`), "root:root 600", name);
        assert.equal(owner("/etc/garm/config.toml"), "root:garm 640");
    });
});

describe("the storage", () => {
    const record = (): { free_bytes_at_first_install: number; pool_bytes: number } => JSON.parse(readFileSync("/var/lib/runner-node/storage.json", "utf8"));
    const pool = (): any => incus(`/1.0/storage-pools/${D.pool}`);

    test("the pool is ZFS on a file of the root filesystem", () => {
        assert.equal(pool().driver, "zfs");
        const source = pool().config.source;
        assert.ok(statSync(source).isFile(), `${source} is not a file`);
        assert.equal(statSync(source).dev, statSync("/").dev, "the file is not on the root filesystem");
    });

    test("the file has the size of the rule", () => {
        // The share of the space that was free at the first install, in whole MiB.
        const expected = poolBytes(record().free_bytes_at_first_install, D.storage_share_percent);
        assert.equal(record().pool_bytes, expected);
        assert.equal(statSync(pool().config.source).size, expected);
    });

    test("the pool is the one of the first install", () => {
        // A second apply must not make it again: the pool keeps the identity it was given once.
        assert.equal(run("zpool", "get", "-Hp", "-o", "value", "guid", pool().config["zfs.pool_name"]), readFileSync("/var/lib/runner-node/pool-guid", "utf8").trim());
    });

    test("the cache of ZFS is capped", () => {
        assert.equal(Number(readFileSync("/sys/module/zfs/parameters/zfs_arc_max", "utf8")), D.zfs_arc_max_mib * 1024 * 1024);
    });
});

describe("the capacity", () => {
    test("the limits of the project are the totals of the pool", () => {
        const project = incus(`/1.0/projects/${D.project}`).config;
        assert.deepEqual([project["limits.virtual-machines"], project["limits.containers"], project["limits.memory"], project["limits.cpu"]],
            [String(D.slots), "0", `${D.slots * D.vm_memory_mib}MiB`, String(D.slots * D.vm_vcpus)]);
    });

    test("the flavour is the declared size", () => {
        const profile = incus(`/1.0/profiles/${D.profile}?project=${D.project}`);
        assert.deepEqual([profile.config["limits.cpu"], profile.config["limits.memory"]], [String(D.vm_vcpus), `${D.vm_memory_mib}MiB`]);
        assert.deepEqual(profile.devices.root, { type: "disk", path: "/", pool: D.pool, size: `${D.vm_disk_gib}GiB` });
    });

    test("one VM more than the slots is refused", () => {
        // The VMs that wait for a job and those that run one are in the project already, and often fill it: the
        // test adds empty VMs, never started, until one is refused, and the project must then hold exactly the slots.
        const there = (): number => (incus(`/1.0/instances?project=${D.project}`) as string[]).length;
        const created: string[] = [];
        try {
            for (let index = 0; index <= D.slots; index++) {
                const name = `acceptance-limit-${index}`;
                const before = there();
                const made = spawnSync("incus", ["init", "--project", D.project, "--vm", "--empty", "--profile", D.profile, name], { encoding: "utf8" });
                if (made.status !== 0) {
                    assert.match(made.stderr.toLowerCase(), /reached maximum number of instances/);
                    // GARM makes and destroys VMs meanwhile: the project was full just before, or is just after.
                    assert.ok(before === D.slots || there() === D.slots, `refused with ${before} VMs in the project, and the slots are ${D.slots}: ${made.stderr}`);
                    return;
                }
                created.push(name);
                assert.ok(there() <= D.slots, `the project holds ${there()} VMs: its limit is ${D.slots}`);
            }
            assert.fail(`the project took ${created.length} VMs more: its limit is ${D.slots}`);
        } finally {
            for (const name of created) run("incus", "delete", "--project", D.project, "--force", name);
        }
    });
});

describe("the VMs that wait for a job", () => {
    const garm = (...words: string[]): any => JSON.parse(run("garm-cli", "--format", "json", ...words) || "null") ?? [];

    test("every scale set may fill the node, and keeps its share of the VMs that the node declares ready", () => {
        const sets = garm("scaleset", "list") as ScaleSet[];
        if (sets.length === 0) console.log("no scale set is registered on this node: nothing keeps a VM ready yet");
        assert.deepEqual(sets.map((each) => ({ id: each.id, name: each.name, idle: each.min_idle_runners ?? 0, most: each.max_runners ?? 0 })), wanted(sets, { slots: D.slots, idle_vms: D.idle_vms }),
            "sudo node /usr/local/lib/runner-node/scale-sets.ts");
    });

    test("no VM that waits for a job was made from an image older than the one of today", () => {
        // Incus writes on a VM the image it was made from. A VM that runs a job is not looked at: it ends with its job.
        const fingerprint = image().fingerprint;
        for (const scaleSet of garm("scaleset", "list") as ScaleSet[]) {
            for (const runner of (garm("scaleset", "runner", "list", String(scaleSet.id)) as Runner[]).filter(waits)) {
                const found = spawnSync("incus", ["query", `/1.0/instances/${runner.name}?project=${D.project}`], { encoding: "utf8" });
                // GARM has it in its list and has not made it yet, or took it away since the list.
                if (found.status !== 0) continue;
                assert.equal(JSON.parse(found.stdout).config["volatile.base_image"], fingerprint, `${runner.name} waits for a job with an image that is not the one of today: sudo node /usr/local/lib/runner-node/scale-sets.ts --replace`);
            }
        }
    });
});

describe("the network", () => {
    test("the bridge has the declared address and no IPv6", () => {
        const bridge = incus(`/1.0/networks/${D.bridge}`).config;
        assert.deepEqual([bridge["ipv4.address"], bridge["ipv6.address"], bridge["ipv4.nat"]], [`${D.bridge_address}/${D.bridge_prefix}`, "none", "true"]);
    });

    test("every job is alone on the bridge", () => {
        assert.deepEqual(incus(`/1.0/profiles/${D.profile}?project=${D.project}`).devices.eth0, { type: "nic", network: D.bridge, name: "eth0", "security.port_isolation": "true" });
    });

    test("the rules are loaded as they are written", () => {
        const table = JSON.parse(run("nft", "-j", "list", "table", "inet", "runner_node")).nftables as any[];
        const chains = Object.fromEntries(table.filter((each) => "chain" in each).map((each) => [each.chain.name, each.chain.hook]));
        assert.deepEqual(chains, { to_the_node: "input", through_the_node: "forward" });
        const text = run("nft", "list", "table", "inet", "runner_node");
        for (const network of D.denied_networks) assert.ok(text.includes(network), network);
        assert.ok(text.includes(`iifname != "${D.bridge}" return`));
        assert.ok(text.includes(`ip daddr ${D.bridge_address} tcp dport ${D.garm_port} accept`));
        assert.ok(text.includes(`ip daddr ${D.bridge_address} tcp dport ${D.mirror_port} accept`));
        assert.equal((text.match(/ip daddr \S+ tcp dport \d+ accept/g) ?? []).length, 2, "a job reaches two ports of the node and no more");
        assert.ok(text.includes("ip daddr @denied meta l4proto tcp reject with tcp reset"));
        assert.equal(run("nft", "--check", "--file", "/etc/runner-node/firewall.nft"), "");
    });

    test("the bridge overlaps no other network of the node", () => {
        const range = (network: string): [number, number] => {
            const [address, prefix = "32"] = network.split("/");
            const first = address!.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);
            const size = 2 ** (32 - Number(prefix));
            return [Math.floor(first / size) * size, Math.floor(first / size) * size + size - 1];
        };
        const ours = range(`${D.bridge_address}/${D.bridge_prefix}`);
        const routes = (JSON.parse(run("ip", "-4", "-json", "route")) as { dst: string; dev: string }[]).filter((route) => route.dev !== D.bridge && route.dst !== "default").map((route) => route.dst);
        assert.deepEqual(routes.filter((route) => range(route)[0] <= ours[1] && ours[0] <= range(route)[1]), []);
    });
});

describe("the image of a job", () => {
    test("the image is there, is a VM image, and is young", () => {
        // The image is made again every week, for the corrections of Ubuntu. An image older than the declared age
        // means that the timer stopped.
        const found = image();
        assert.equal(found.type, "virtual-machine");
        const days = (Date.now() - Date.parse(found.created_at)) / 86_400_000;
        assert.ok(days < D.image_max_age_days, `the image is ${Math.floor(days)} days old: journalctl -u runner-node-image`);
        assert.match(found.properties["runner-agent"] ?? "", /^\d+\.\d+\.\d+$/);
    });

    test("the provider makes virtual machines in the project", () => {
        const config = readFileSync("/etc/garm/garm-provider-incus.toml", "utf8");
        assert.ok(config.includes('instance_type = "virtual-machine"'));
        assert.ok(config.includes(`project_name = "${D.project}"`));
        assert.ok(config.includes("include_default_profile = false"));
    });

    test("nested virtualization is on", () => {
        const values = ["kvm_intel", "kvm_amd"].map((module) => `/sys/module/${module}/parameters/nested`).filter((path) => existsSync(path)).map((path) => readFileSync(path, "utf8").trim());
        assert.ok(["1", "Y"].includes(values[0] ?? ""), `nested is ${values}`);
    });
});
