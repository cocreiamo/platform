// The rules of the node that need no node: they run anywhere, with Node alone.
//
//   node unit.test.ts
//
// `mise run test` of the repository runs this file too.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { declared, flatYaml } from "./declared.ts";
import { type AgentRelease, agentDaysBehind, agentTooOld, freeBytesOfDf, poolBytes } from "./rules.ts";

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
