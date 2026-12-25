// Builds the image that every job VM starts from, and publishes it under the name that the registrations use.
// The role runner_node installs it; a timer runs it every week, and the apply when the pins changed. To run it now:
//
//   sudo systemctl start runner-node-image.service
//
// The image is the pinned base (an Ubuntu cloud image of one day), the pinned runner agent of GitHub, unpacked where
// GARM looks for it, the pinned Docker Engine, and what the agent needs to start, the newest that Ubuntu has today.
// Nothing for the jobs: a job runs in the container that its workflow names. The build downloads nothing itself
// but the packages of Ubuntu: the apply downloaded the rest, and this program checks each file again.
//
// It builds in a VM of the project of the jobs, so it takes one of the slots while it runs. The scale sets keep
// VMs ready that fill the slots, so the build first empties the node of them (scale-sets.ts, `hold`): the VMs that
// wait for a job are destroyed, no new one is kept ready, and one slot is left free. A VM that runs a job is not
// touched: the build waits for one of them to end, a quarter of an hour at most. At the end, built or not, the scale
// sets are what the node declares again, and GARM makes the ready VMs anew: from the image that was just
// published, so no VM that waits is older than the image. When the build fails nothing changed: the image in use
// stays, and the timer tries again the next week.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { declare, garmRuns, hold } from "./scale-sets.ts";

type Pinned = { file: string; sha256: string };
type Declared = {
    project: string;
    profile: string;
    image: string;
    packages: string[];
    agent: Pinned & { version: string };
    base: Pinned & { serial: string };
    docker: { version: string; mirrored: string; mirror: string; packages: Pinned[] };
};

const declaration = readFileSync(process.env.RUNNER_NODE_IMAGE ?? "/etc/runner-node/image.json");
const declared = JSON.parse(declaration.toString()) as Declared;
const builder = "image-build";
const base = "image-build-base";
const work = mkdtempSync(join(tmpdir(), "runner-node-image-"));
// On a machine where GARM is stopped nothing makes a VM: there is nothing to hold.
const held = garmRuns();

/** Runs a program and stops the build when it fails. Its output goes where ours goes: the journal. */
function run(program: string, ...words: string[]): void {
    const done = spawnSync(program, words, { stdio: "inherit" });
    if (done.status !== 0) throw new Error(`${program} ${words.slice(0, 6).join(" ").split("\n")[0]}: ${done.error?.message ?? `it ended with ${done.status ?? done.signal}`}`);
}

/** The same, for what may fail: taking away what a build before this one left. */
function attempt(program: string, ...words: string[]): boolean {
    return spawnSync(program, words, { stdio: "ignore" }).status === 0;
}

// The project comes first: after the `--` of `incus exec`, a word belongs to the command in the VM.
const incus = (...words: string[]): void => run("incus", "--project", declared.project, ...words);
const inBuilder = (...words: string[]): void => incus("exec", builder, "--", ...words);

async function sha256(file: string): Promise<string> {
    const hash = createHash("sha256");
    for await (const piece of createReadStream(file)) hash.update(piece as Buffer);
    return hash.digest("hex");
}

/** Takes away the builder and its base: at the end, and at the start for what a build that was killed left. */
function takeAway(): void {
    attempt("incus", "delete", "--project", declared.project, "--force", builder);
    attempt("incus", "image", "delete", "--project", declared.project, base);
}

// What runs inside the builder, where nothing but the base exists: bash is the one language it has.
const inside = `
    set -euo pipefail
    export DEBIAN_FRONTEND=noninteractive
    apt-get update --quiet
    apt-get upgrade --yes --quiet
    # shellcheck disable=SC2086
    apt-get install --yes --quiet --no-install-recommends $PACKAGES
    # The cloud image of Ubuntu brings snapd, which nothing here uses: out, to keep the image small.
    apt-get purge --yes --quiet snapd

    # Docker Engine, from the four pinned packages. What they need beside themselves comes from Ubuntu.
    apt-get install --yes --quiet --no-install-recommends /tmp/docker/*.deb
    install -D --mode 0644 /tmp/docker/hosts.toml "/etc/docker/certs.d/$MIRRORED/hosts.toml"

    # The user of the job, as GARM names it, with the agent where GARM looks for it: it then downloads nothing.
    id runner >/dev/null 2>&1 || useradd --create-home --shell /bin/bash runner
    install --directory --owner runner --group runner /home/runner/actions-runner
    tar --extract --gzip --file /tmp/agent.tar.gz --directory /home/runner/actions-runner
    /home/runner/actions-runner/bin/installdependencies.sh
    chown --recursive runner:runner /home/runner/actions-runner
    # The job starts its container: the user of the job may use Docker. That is root in this VM, and the VM is the wall.
    usermod --append --groups docker runner

    # A job may start virtual machines of its own without being root, as on a runner of GitHub.
    echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' > /etc/udev/rules.d/99-kvm-for-the-job.rules

    # Nothing of the build stays: the next start is a first start.
    apt-get clean
    rm -rf /var/lib/apt/lists/* /tmp/agent.tar.gz /tmp/docker
    cloud-init clean --logs --machine-id
    fstrim --all || true
`;

async function build(): Promise<void> {
    for (const pinned of [declared.agent, declared.base, ...declared.docker.packages]) {
        const found = await sha256(pinned.file);
        if (found !== pinned.sha256) throw new Error(`${pinned.file} is not the pinned file: its SHA-256 is ${found}, the pin says ${pinned.sha256}`);
    }

    takeAway();
    if (held) await hold(true);

    // The cloud image of Ubuntu is a disk. Incus wants a few words about it beside it.
    writeFileSync(join(work, "metadata.yaml"), [
        "architecture: x86_64",
        `creation_date: ${Math.floor(Date.now() / 1000)}`,
        "properties:",
        `  description: Ubuntu 24.04 cloud image of ${declared.base.serial}`,
        "  os: ubuntu",
        "  release: noble",
        `  serial: "${declared.base.serial}"`,
        "",
    ].join("\n"));
    run("tar", "--create", "--gzip", "--file", join(work, "metadata.tar.gz"), "--directory", work, "metadata.yaml");
    incus("image", "import", join(work, "metadata.tar.gz"), declared.base.file, "--alias", base, "--quiet");
    incus("launch", base, builder, "--vm", "--profile", declared.profile, "--quiet");

    // The VM answers when its agent of Incus is up, and is ready when cloud-init has finished.
    let answers = false;
    for (let attempts = 0; attempts < 120 && !answers; attempts++) {
        answers = attempt("incus", "exec", "--project", declared.project, builder, "--", "true");
        if (!answers) await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    if (!answers) throw new Error(`the VM ${builder} did not answer in 10 minutes: incus console --project ${declared.project} ${builder} --show-log`);
    attempt("incus", "exec", "--project", declared.project, builder, "--", "cloud-init", "status", "--wait");

    incus("file", "push", "--quiet", declared.agent.file, `${builder}/tmp/agent.tar.gz`);
    // Docker asks the cache of the node first for an image of ghcr.io, and ghcr.io itself when the cache does not
    // answer. `registry-mirrors` of Docker is for Docker Hub alone. This file is the registry host configuration
    // of containerd (https://github.com/containerd/containerd/blob/main/docs/hosts.md), which Docker Engine reads
    // from its own folder since it keeps its images in containerd.
    writeFileSync(join(work, "hosts.toml"), `server = "https://${declared.docker.mirrored}"\n\n[host."${declared.docker.mirror}"]\n  capabilities = ["pull", "resolve"]\n`);
    for (const file of [...declared.docker.packages.map((each) => each.file), join(work, "hosts.toml")]) incus("file", "push", "--quiet", "--create-dirs", file, `${builder}/tmp/docker/`);
    inBuilder("env", `PACKAGES=${declared.packages.join(" ")}`, `MIRRORED=${declared.docker.mirrored}`, "bash", "-c", inside);
    incus("stop", builder);
    incus("publish", builder, "--alias", declared.image, "--reuse", "--quiet", "description=The VM of one job",
        `runner-agent=${declared.agent.version}`, `base-serial=${declared.base.serial}`, `docker=${declared.docker.version}`,
        `declared=${createHash("sha1").update(declaration).digest("hex")}`, `built=${new Date().toISOString()}`);
    console.log(`runner-node: the image ${declared.image} is published, with the runner agent ${declared.agent.version} on the base of ${declared.base.serial}`);
}

try {
    await build();
} catch (error) {
    console.error(`runner-node: the image was not built: ${(error as Error).message}`);
    process.exitCode = 1;
} finally {
    takeAway();
    rmSync(work, { recursive: true, force: true });
    try {
        if (held) declare();
    } catch (error) {
        console.error(`runner-node: the scale sets keep no VM ready until the next apply: ${(error as Error).message}`);
        process.exitCode = 1;
    }
}
