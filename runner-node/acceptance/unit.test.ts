// The rules of the node that need no node: they run anywhere that holds this repository, with Node alone.
//
//   node unit.test.ts
//
// `mise run test` of the repository runs this file too.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runInTest } from "../../lib/run-in-test.ts";
import { declared, flatYaml } from "./declared.ts";
import { untilEmpty } from "./emptied.ts";
import { waits, wanted } from "../roles/runner_node/files/scale-sets.ts";
import { type AgentRelease, agentDaysBehind, agentTooOld, freeBytesOfDf, memoryNeededMib, poolBytes } from "./rules.ts";

const here = import.meta.dirname;
const read = (...path: string[]): string => readFileSync(join(here, ...path), "utf8");

test("the pool is 95 percent of the free space of the fixture", () => {
    const free = freeBytesOfDf(read("fixtures", "df-root-of-a-node.txt"));
    assert.equal(free, 894283415552);
    const size = poolBytes(free, 95);
    assert.equal(size, 849568858112);
    assert.equal(size % (1024 * 1024), 0, "a whole number of MiB");
    assert.ok(size <= free * 95 / 100 && size > free * 95 / 100 - 1024 * 1024);
});

test("an answer that is not of df is refused", () => {
    for (const wrong of ["", "Avail\n", "Avail\n12G\n", "Filesystem Avail\n/dev/sda 12\n", "Avail\n1\n2\n"]) assert.throws(() => freeBytesOfDf(wrong), JSON.stringify(wrong));
});

test("a disk too small for one job is refused, and a share that is not a share", () => {
    assert.throws(() => poolBytes(10 * 1024 ** 3, 95));
    assert.throws(() => poolBytes(894283415552, 100));
});

// The capacity: README.md, "The capacity, and the VMs that wait".
test("the default capacity is 3 VMs of 3.5 GiB, and fits a machine of 16 GB with every VM full", () => {
    const values = declared("/nowhere");
    assert.deepEqual([values.slots, values.vm_vcpus, values.vm_memory_mib], [3, 4, 3584]);
    // What the kernel of a machine sold with 16 GB counts: MemTotal, 15743460 kB. Ansible gives it in whole MiB.
    const machine = Math.floor(15743460 / 1024);
    const needed = memoryNeededMib(values.slots, values.vm_memory_mib, values.zfs_arc_max_mib);
    assert.equal(needed, 13824);
    assert.ok(needed <= machine, `${needed} MiB are needed, the machine has ${machine}`);
    // The apply refuses by the same rule.
    assert.ok(read("..", "roles", "runner_node", "tasks", "preflight.yml").includes("(runner_node_slots * runner_node_vm_memory_mib + runner_node_zfs_arc_max_mib + 2048) <= ansible_facts.memtotal_mb"));
});

// The size of a job VM and the inherited checks: ../job-needs.ts, and README.md, "The capacity, and the VMs that wait".
test("the apply refuses a job VM with no room for the hungriest inherited check, and names the check", () => {
    const values = declared("/nowhere");
    // The apply reads the numbers that the command wrote from the costs, beside the pins, and the tests read the same.
    assert.match(read("..", "playbook.yml"), /vars_files:\n {4}- pins\.yml\n {4}- job-needs\.yml\n/);
    assert.deepEqual([values.hungriest_check, values.hungriest_check_memory_mib, values.vm_taken_before_a_check_mib, values.vm_memory_least_mib], ["measure-pages", 1200, 1100, 3003]);
    assert.ok(values.vm_memory_mib >= values.vm_memory_least_mib, "the default is refused by its own apply");
    const preflight = read("..", "roles", "runner_node", "tasks", "preflight.yml");
    assert.ok(preflight.includes("[] if runner_node_vm_memory_mib >= runner_node_vm_memory_least_mib"));
    assert.ok(preflight.includes("' MiB has no room for the inherited check ' ~ runner_node_hungriest_check ~ ': '"), "the refusal names the check");
    assert.ok(preflight.includes("'give runner_node_vm_memory_mib ' ~ runner_node_vm_memory_least_mib ~ ' or more in /etc/runner-node/overrides.yml'"), "the refusal says what to write");
    // An override may make the VM smaller, and then the apply refuses it: the override that the README shows is larger.
    const override = /^ {4}runner_node_vm_memory_mib: (\d+)$/m.exec(read("..", "README.md"))?.[1];
    assert.ok(Number(override) >= values.vm_memory_least_mib, `the README shows an override of ${override} MiB, which the apply refuses`);
});

test("as many VMs stand ready as the node has slots, and the apply refuses more", () => {
    const values = declared("/nowhere");
    assert.equal(values.idle_vms, values.slots, "the node is always full: of VMs that run a job, and of VMs that wait for one");
    assert.ok(read("..", "roles", "runner_node", "tasks", "preflight.yml").includes("[] if runner_node_idle_vms <= runner_node_slots"));
});

test("one scale set keeps every ready VM, several share them in whole VMs, and each may fill the node", () => {
    const set = (id: number, enabled = true, idle = 0, most = 3): { id: number; name: string; enabled: boolean; min_idle_runners: number; max_runners: number } => ({ id, name: `set-${id}`, enabled, min_idle_runners: idle, max_runners: most });
    assert.deepEqual(wanted([], { slots: 4, idle_vms: 4 }), []);
    assert.deepEqual(wanted([set(1)], { slots: 4, idle_vms: 4 }), [{ id: 1, name: "set-1", idle: 4, most: 4 }]);
    assert.deepEqual(wanted([set(1), set(2)], { slots: 4, idle_vms: 4 }).map((each) => [each.idle, each.most]), [[2, 4], [2, 4]]);
    // Three scale sets and four ready VMs: one each, and the fourth slot is free for whoever has a job.
    assert.deepEqual(wanted([set(1), set(2), set(3)], { slots: 4, idle_vms: 4 }).map((each) => each.idle), [1, 1, 1]);
    // A scale set that was turned off keeps no VM ready, and takes no share from the others.
    assert.deepEqual(wanted([set(1), set(2, false)], { slots: 4, idle_vms: 3 }).map((each) => [each.idle, each.most]), [[3, 4], [0, 4]]);
    assert.deepEqual(wanted([set(1)], { slots: 4, idle_vms: 0 }).map((each) => [each.idle, each.most]), [[0, 4]]);
});

test("while the image is built no scale set keeps a VM ready, and each leaves one slot to the build", () => {
    const sets = [{ id: 1, name: "one", enabled: true }, { id: 2, name: "two", enabled: false }];
    assert.deepEqual(wanted(sets, { slots: 4, idle_vms: 4 }, true).map((each) => [each.idle, each.most]), [[0, 3], [0, 3]]);
    assert.deepEqual(wanted(sets, { slots: 1, idle_vms: 1 }, true).map((each) => [each.idle, each.most]), [[0, 0], [0, 0]]);
});

test("a VM waits until it runs a job: one that runs a job, or is on its way out, is never waited for or taken away", () => {
    for (const [status, agent] of [["pending_create", "pending"], ["creating", "pending"], ["running", "pending"], ["running", "installing"], ["running", "idle"]] as const) assert.ok(waits({ name: "job-1", status, runner_status: agent }), `${status}, ${agent}`);
    for (const [status, agent] of [["running", "active"], ["running", "terminated"], ["running", "failed"], ["pending_delete", "idle"], ["pending_force_delete", "idle"], ["deleting", "idle"], ["deleted", "terminated"], ["error", "pending"]] as const) assert.ok(!waits({ name: "job-1", status, runner_status: agent }), `${status}, ${agent}`);
});

// The program that holds the scale sets, with a GARM that is three small programs in a folder: `garm-cli`, which
// keeps the scale sets in a file and writes down what it was asked, `incus` and `systemctl`. That GARM does what the
// real one does when a scale set keeps no VM ready any more: it takes away the runners that wait, and no other.
const FAKE_GARM = `#!/usr/bin/env node
const { readFileSync, writeFileSync } = require("node:fs");
const file = process.env.FAKE_GARM_STATE;
const state = JSON.parse(readFileSync(file, "utf8"));
const words = process.argv.slice(2).filter((word, index, all) => word !== "--format" && all[index - 1] !== "--format");
const value = (name) => Number(words[words.indexOf(name) + 1]);
state.asked.push(words.join(" "));
let answer = "";
let code = 0;
if (words[0] === "profile") state.signedIn = true;
else if (!state.signedIn) [answer, code] = ["Error: unauthorized", 1];
else if (words.join(" ") === "scaleset list") answer = JSON.stringify(state.sets);
else if (words.slice(0, 2).join(" ") === "scaleset update") {
    const set = state.sets.find((each) => String(each.id) === words[2]);
    [set.min_idle_runners, set.max_runners] = [value("--min-idle-runners"), value("--max-runners")];
    answer = JSON.stringify(set);
} else if (words.slice(0, 3).join(" ") === "scaleset runner list") {
    answer = JSON.stringify(state.runners);
    if (state.sets.every((each) => each.min_idle_runners === 0)) state.runners = state.runners.filter((each) => each.runner_status === "active");
} else [answer, code] = ["Error: not a command of the fake", 1];
writeFileSync(file, JSON.stringify(state));
(code === 0 ? process.stdout : process.stderr).write(answer + "\\n");
process.exit(code);
`;

/** Runs scale-sets.ts with the fake GARM, on the scale sets and runners given. Gives what it said and what it asked. */
function holdScaleSets(mode: string[], sets: object[], runners: object[] = [], signedIn = true): { code: number; said: string; asked: string[]; sets: { min_idle_runners: number; max_runners: number }[] } {
    const folder = mkdtempSync(join(tmpdir(), "runner-node-scale-sets-"));
    try {
        writeFileSync(join(folder, "garm-cli"), FAKE_GARM, { mode: 0o755 });
        writeFileSync(join(folder, "systemctl"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
        // Three VMs are in the project: one slot of the four is free.
        writeFileSync(join(folder, "incus"), "#!/bin/sh\nprintf 'job-1\\njob-2\\njob-3\\n'\n", { mode: 0o755 });
        writeFileSync(join(folder, "state.json"), JSON.stringify({ sets, runners, signedIn, asked: [] }));
        writeFileSync(join(folder, "scale-sets.json"), JSON.stringify({ project: "jobs", slots: "4", idle_vms: 4, password_file: "/nowhere/admin-password" }));
        const done = runInTest(process.execPath, [join(here, "..", "roles", "runner_node", "files", "scale-sets.ts"), ...mode],
            { env: { ...process.env, PATH: `${folder}:${process.env.PATH}`, FAKE_GARM_STATE: join(folder, "state.json"), RUNNER_NODE_SCALE_SETS: join(folder, "scale-sets.json") } });
        const state = JSON.parse(readFileSync(join(folder, "state.json"), "utf8")) as { asked: string[]; sets: { min_idle_runners: number; max_runners: number }[] };
        return { code: done.status, said: done.output, asked: state.asked, sets: state.sets };
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}

test("a scale set that was registered before is given the slots and the ready VMs, and one that has them is left alone", () => {
    // GARM leaves out a number that is zero: the scale set of a node that kept no VM ready.
    const before = [{ id: 7, name: "linux-x64-ephemeral", enabled: true, max_runners: 3 }];
    const changed = holdScaleSets([], before);
    assert.deepEqual([changed.code, changed.said], [0, "runner-node: the scale set linux-x64-ephemeral keeps 4 VMs ready and makes 4 at most; before, 0 and 3\n"]);
    assert.deepEqual(changed.asked, ["scaleset list", "scaleset update 7 --min-idle-runners 4 --max-runners 4"]);
    // A second apply changes nothing, and says nothing: the task of the role reads "changed" from what is said.
    const same = holdScaleSets([], changed.sets);
    assert.deepEqual([same.code, same.said, same.asked], [0, "", ["scaleset list"]]);
});

test("a dry run says what the scale sets would be given, and gives nothing", () => {
    const dry = holdScaleSets(["--check"], [{ id: 7, name: "linux-x64-ephemeral", enabled: true, max_runners: 3 }]);
    assert.deepEqual([dry.code, dry.said], [0, "runner-node: the scale set linux-x64-ephemeral would keep 4 VMs ready and makes 4 at most; before, 0 and 3\n"]);
    assert.deepEqual(dry.asked, ["scaleset list"]);
});

test("the VMs that wait are replaced by GARM alone: the program asks for none to be kept, waits, and gives the numbers back", () => {
    const runners = [{ name: "job-1", status: "running", runner_status: "active" }, { name: "job-2", status: "running", runner_status: "idle" }, { name: "job-3", status: "running", runner_status: "idle" }];
    const replaced = holdScaleSets(["--replace"], [{ id: 7, name: "linux-x64-ephemeral", enabled: true, min_idle_runners: 4, max_runners: 4 }], runners);
    assert.equal(replaced.code, 0, replaced.said);
    // Never a command that takes a runner away: GARM does that, and only to a runner that waits.
    assert.deepEqual(replaced.asked, ["scaleset list", "scaleset update 7 --min-idle-runners 0 --max-runners 3", "scaleset runner list 7", "scaleset runner list 7",
        "scaleset list", "scaleset update 7 --min-idle-runners 4 --max-runners 4"]);
    assert.deepEqual(replaced.sets.map((each) => [each.min_idle_runners, each.max_runners]), [[4, 4]]);
});

test("a sign-in of root that ended is renewed with the password of the admin, once", () => {
    const renewed = holdScaleSets([], [{ id: 7, name: "linux-x64-ephemeral", enabled: true, min_idle_runners: 4, max_runners: 4 }], [], false);
    assert.deepEqual([renewed.code, renewed.said], [0, ""]);
    assert.deepEqual(renewed.asked, ["scaleset list", "profile login --username admin --password-file /nowhere/admin-password", "scaleset list"]);
});

test("an option that the program does not know changes nothing", () => {
    const refused = holdScaleSets(["--empty"], [{ id: 7, name: "linux-x64-ephemeral", enabled: true, max_runners: 3 }]);
    assert.equal(refused.code, 1);
    assert.deepEqual(refused.asked, []);
});

test("the scale sets are held last, when the image they make VMs from is there, and the build holds them itself", () => {
    const steps = [...read("..", "roles", "runner_node", "tasks", "main.yml").matchAll(/import_tasks: (\S+)/g)].map((match) => match[1]);
    assert.deepEqual(steps.slice(-3), ["garm.yml", "image.yml", "scale-sets.yml"]);
    const build = read("..", "roles", "runner_node", "files", "build-image.ts");
    assert.ok(build.indexOf("await hold(true)") > 0 && build.indexOf("await hold(true)") < build.indexOf('incus("launch"'), "the build must empty the node of ready VMs before it starts its own");
    assert.match(build, /finally \{[^]*if \(held\) declare\(\);/, "the build must give the ready VMs back, built or not");
});

test("the README and the canary say the declared capacity", () => {
    const values = declared("/nowhere");
    const readme = read("..", "README.md");
    assert.ok(readme.includes(`--min-idle-runners 0 --max-runners ${values.slots} `), "the command that registers a scale set does not give it the slots of the node");
    assert.ok(readme.includes(`\`${values.slots}\` is the number of slots of the node.`), "the sentence above that command names another number");
    assert.ok(readme.includes(`${values.vm_vcpus} processors, ${values.vm_memory_mib / 1024} GiB of memory`), "the size of a job");
    assert.ok(readme.includes(`${values.slots} VMs of ${values.vm_memory_mib / 1024} GiB`), "the default capacity");
    assert.match(read("..", "..", ".github", "workflows", "runner-canary.yml"), new RegExp(`memory-mib:[^]*?default: ${values.vm_memory_mib}\n`));
});

// The pinned agent grows old: README.md, "The agent grows old".
const releases = JSON.parse(read("fixtures", "releases-of-the-runner-agent.json")) as AgentRelease[];

test("the newest agent is no day behind, however old it is", () => {
    assert.equal(agentDaysBehind(releases, "v2.339.1", new Date("2027-06-01T00:00:00Z")), 0);
});

test("an agent is behind since the first release after it, not since the newest", () => {
    // v2.338.2 was followed by v2.339.0 on 10 December, then by v2.339.1: the clock started on the 10th.
    assert.equal(agentDaysBehind(releases, "v2.338.2", new Date("2026-12-24T12:00:00Z")), 14);
    assert.equal(agentDaysBehind(releases, "v2.338.2", new Date("2027-01-22T12:00:00Z")), 43);
});

test("a release that GitHub marks as not final does not start the clock", () => {
    // v2.338.0 was followed by v2.338.1, a pre-release, then by v2.338.2 on 26 October.
    assert.equal(agentDaysBehind(releases, "v2.338.0", new Date("2026-10-27T15:00:00Z")), 1);
});

test("the line about an old agent names the agent, the days and what to do", () => {
    assert.equal(agentTooOld("v2.338.2", 43, 42),
        "the pinned runner agent v2.338.2 has had a newer one for 43 days, more than the 42 allowed, and GitHub gives it no job after 63: apply a newer release of this repository");
});

test("the days allowed leave time before GitHub stops giving jobs", () => {
    const allowed = declared("/nowhere").agent_max_days_behind as number;
    assert.ok(allowed >= 7 && allowed <= 63 - 14, `${allowed} days: under two weeks would be left to apply a newer release`);
});

// Everything that is downloaded is pinned: pins.yml, and Renovate moves it.
const pins = read("..", "pins.yml");
const renovate = JSON.parse(read("..", "..", "renovate.json")) as { customManagers: { managerFilePatterns: string[]; matchStrings: string[] }[]; customDatasources: Record<string, unknown> };

/** What the custom manager of Renovate finds in pins.yml: every match of every pattern, as Renovate reads them. */
function found(): Record<string, string>[] {
    const manager = renovate.customManagers.find((each) => each.managerFilePatterns.includes("/^runner-node/pins\\.yml$/"));
    assert.ok(manager, "renovate.json has no custom manager for runner-node/pins.yml");
    return manager.matchStrings.flatMap((pattern) => [...pins.matchAll(new RegExp(pattern, "g"))].map((match) => ({ ...match.groups })));
}

test("Renovate finds every pin, with where its releases are", () => {
    const byName = Object.fromEntries(found().map((each) => [each.depName, each]));
    assert.deepEqual(Object.keys(byName).sort(), ["actions/runner", "cloudbase/garm", "cloudbase/garm-provider-incus", "com.ubuntu.cloud:server:24.04:amd64", "containerd.io", "distribution/distribution", "docker-buildx-plugin", "docker-ce", "ghcr.io/astral-sh/uv", "node"]);
    assert.equal(found().length, 10, "a pin is found twice");
    const values = declared("/nowhere");
    assert.deepEqual([byName["cloudbase/garm"]!.datasource, byName["cloudbase/garm"]!.currentValue], ["github-releases", values.garm_version]);
    assert.deepEqual([byName["cloudbase/garm-provider-incus"]!.datasource, byName["cloudbase/garm-provider-incus"]!.currentValue], ["github-releases", values.provider_version]);
    assert.deepEqual([byName["actions/runner"]!.datasource, byName["actions/runner"]!.currentValue], ["github-releases", values.agent_version]);
    assert.deepEqual([byName.node!.datasource, byName.node!.currentValue], ["node-version", values.node_version]);
    const base = byName["com.ubuntu.cloud:server:24.04:amd64"]!;
    assert.deepEqual([base.datasource, base.currentValue, base.versioning], ["custom.ubuntu-noble-cloud-image", values.image_base_serial, "loose"]);
    assert.ok("ubuntu-noble-cloud-image" in renovate.customDatasources, "the datasource of the image base is not defined");
    assert.deepEqual([byName["distribution/distribution"]!.datasource, byName["distribution/distribution"]!.currentValue], ["github-releases", values.registry_version]);
    // The packages of Docker: a version of Debian, quotes left out, and the repository of Docker for Ubuntu 24.04.
    const repository = "https://download.docker.com/linux/ubuntu?suite=noble&components=stable&binaryArch=amd64";
    assert.deepEqual([byName["docker-ce"]!.datasource, byName["docker-ce"]!.currentValue, byName["docker-ce"]!.registryUrl], ["deb", values.docker_version, repository]);
    assert.deepEqual([byName["containerd.io"]!.datasource, byName["containerd.io"]!.currentValue, byName["containerd.io"]!.registryUrl], ["deb", values.containerd_version, repository]);
    assert.deepEqual([byName["docker-buildx-plugin"]!.datasource, byName["docker-buildx-plugin"]!.currentValue, byName["docker-buildx-plugin"]!.registryUrl], ["deb", values.buildx_version, repository]);
    const image = byName["ghcr.io/astral-sh/uv"]!;
    assert.deepEqual([image.datasource, image.currentValue, image.currentDigest], ["docker", values.test_image_tag, values.test_image_digest]);
});

test("every version in pins.yml is one that Renovate finds, and has a checksum beside it", () => {
    const values = declared("/nowhere");
    const versions = Object.keys(values).filter((name) => /_(version|serial|tag)$/.test(name) && pins.includes(`runner_node_${name}:`));
    assert.deepEqual(versions.map((name) => String(values[name])).sort(), found().map((each) => each.currentValue).sort());
    for (const name of versions) {
        const thing = name.replace(/_(version|serial|tag)$/, "");
        const checksum = String(values[name.endsWith("_tag") ? `${thing}_digest` : `${thing}_sha256`]);
        assert.match(checksum, /^(sha256:)?[0-9a-f]{64}$/, `${name} has no SHA-256 beside it`);
    }
});

test("nothing of the image is taken by a name that moves", () => {
    const role = ["defaults/main.yml", "vars/main.yml", "tasks/image.yml", "files/build-image.ts"].map((file) => read("..", "roles", "runner_node", file)).join("\n");
    assert.doesNotMatch(role, /images:|releases\/latest|\/current\/|get\.docker\.com|apt-get install[^\n]* docker/, "an image remote, a newest release, a `current` folder, or a Docker that is not the pinned one");
});

// A node changes when its admin applies a release, and at no other time.
test("nothing on the node follows the releases by itself", () => {
    const folder = join(here, "..", "roles", "runner_node");
    const role = (readdirSync(folder, { recursive: true }) as string[]).filter((file) => /\.(yml|j2|ts)$/.test(file)).map((file) => readFileSync(join(folder, file), "utf8")).join("\n");
    assert.deepEqual([...new Set([...role.matchAll(/[\w-]+\.timer\b/g)].map((match) => match[0]))], ["runner-node-image.timer"], "the one timer of the node builds the image of a job again");
    assert.doesNotMatch(role, /ansible-pull|bootstrap\.sh|ls-remote/, "something of the role applies a release");
});

// The image of a job holds the runner agent and Docker. The environment of a job is the container it names.
test("the image of a job gets no tool of a project", () => {
    // The last four stay until every job runs in a container.
    const allowed = ["ca-certificates", "curl", "gzip", "tar", "git", "unzip", "xz-utils", "zstd"];
    assert.deepEqual((declared("/nowhere").image_packages as string[]).filter((name) => !allowed.includes(name)), [], "packages that the runner agent does not need to start");
});

test("the cache of images mirrors ghcr.io alone, and holds no credential", () => {
    const tasks = read("..", "roles", "runner_node", "tasks", "mirror.yml");
    assert.deepEqual([...tasks.matchAll(/remoteurl: (\S+)/g)].map((match) => match[1]), ["https://ghcr.io"]);
    assert.doesNotMatch(tasks, /username|password|token/i);
    assert.match(tasks, /addr: \{\{ runner_node_bridge_address \}\}:\{\{ runner_node_mirror_port \}\}/, "the cache must answer on the bridge of the jobs alone");
});

test("the canary pulls the image that the pins name, by its digest", () => {
    const values = declared("/nowhere");
    const image = `ghcr.io/astral-sh/uv:${values.test_image_tag}@${values.test_image_digest}`;
    const canary = read("..", "..", ".github", "workflows", "runner-canary.yml");
    assert.equal(canary.split(`--image ${image}`).length - 1, 2, `the two jobs of the canary do not both pull ${image}`);
});

// The reader of the three declared files.
test("a flat file is read, and a file of another shape is refused", () => {
    assert.deepEqual(flatYaml('# a comment\nrunner_node_slots: 3\nrunner_node_serial: "20261213"\nrunner_node_list:\n  - a\n  - 10.0.0.0/8\n\nrunner_node_name: jobs0\n', "a file"),
        { runner_node_slots: 3, runner_node_serial: "20261213", runner_node_list: ["a", "10.0.0.0/8"], runner_node_name: "jobs0" });
    for (const wrong of ["a:\n  b: 1\n", "a: [1, 2]\n", "a: {b: 1}\n", "a: 1 # why\n", "a: 1\na: 2\n", "  - alone\n", "a: |\n  text\n", "a: 1.5\n", "a: yes\n"]) assert.throws(() => flatYaml(wrong, "a file"), JSON.stringify(wrong));
});

// Before its first job, github_side.ts holds the scale sets so that they keep no VM ready, and needs the project
// empty. GARM destroys the VMs that stood ready after `hold` comes back: on 2026-12-25 the test looked at once, found
// them, and failed in 6 seconds on a healthy node, twice.
test("the acceptance test waits for the VMs that stood ready to be destroyed, and looks no more once they are gone", async () => {
    const lists = [["job-a", "job-b", "job-c"], ["job-b"], [], ["job-late"]];
    let asked = 0;
    await untilEmpty("jobs", async () => lists[asked++] ?? [], 5, 1);
    assert.equal(asked, 3);
});

test("a VM that stays, as one that runs a job does, fails the acceptance test after a time that is said, and is named", async () => {
    let asked = 0;
    await assert.rejects(untilEmpty("jobs", async () => (asked++ === 0 ? ["job-a", "job-busy"] : ["job-busy"]), 0.05, 5),
        /^Error: after 0\.05 seconds the project jobs still holds 1 VM \(job-busy\): the VMs that waited for a job are destroyed in a minute or two, so this one runs a job\. Run the test when no job is running$/);
    assert.ok(asked >= 2, "it looked once and gave up");
});

test("github_side.ts gives the scale sets their ready VMs back when its preparation fails: the hook that runs after a failed one", () => {
    // What the file leans on, proved on the Node of this repository: `after` runs when `before` threw. Node did not
    // always do so, and the node runs the Node that pins.yml names, which is this one.
    const folder = mkdtempSync(join(tmpdir(), "runner-node-hooks-"));
    try {
        writeFileSync(join(folder, "hooks.test.ts"), `import { after, before, describe, test } from "node:test";\ndescribe("from a job to no VM", () => {\n    before(async () => { console.log("held"); throw new Error("the project must be empty"); });\n    after(async () => { console.log("given back"); });\n    test("a job", () => { console.log("a job ran"); });\n});\n`);
        const done = runInTest(process.execPath, [join(folder, "hooks.test.ts")], { env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
        assert.match(done.stdout, /held\n(.*\n)*given back\n/);
        assert.doesNotMatch(done.stdout, /a job ran/);
        assert.notEqual(done.status, 0, "a preparation that failed must fail the run");
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
    // And the file itself: what it holds in `before`, it gives back in `after`, whatever `unregister` did.
    const side = read("github_side.ts");
    assert.match(side, /held = garmRuns\(\);\n\s+if \(held\) await hold\(false\);\n\s+await untilEmpty\(/, "the scale sets are held, and then the project is waited for");
    assert.match(side, /after\(async \(\) => \{\n\s+try \{\n\s+await unregister\(\);\n\s+\} finally \{\n[^}]*if \(held\) declare\(\);/, "the ready VMs are given back in a finally");
});
