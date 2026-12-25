// Holds every scale set of GARM to what the node declares: how many job VMs it may make at most, and how many it
// keeps ready before a job asks. The role runner_node installs it and runs it at the end of every apply; the build of
// the image and the acceptance tests use it to empty the node of ready VMs for a while. By hand:
//
//   sudo node /usr/local/lib/runner-node/scale-sets.ts             make every scale set what the node declares
//   sudo node /usr/local/lib/runner-node/scale-sets.ts --check     say what that would change, and change nothing
//   sudo node /usr/local/lib/runner-node/scale-sets.ts --replace   destroy the VMs that wait for a job, and let GARM make new ones
//   sudo node /usr/local/lib/runner-node/scale-sets.ts --hold      destroy them and keep none ready, until the first line is run
//
// A scale set is registered by hand (README.md, "Registering an organization"); these two numbers of it belong to
// the node. GARM keeps `min-idle-runners` runners started and waiting, and never more than `max-runners` in all
// (workers/scaleset/scaleset.go of GARM, targetRunners: the smaller of min-idle-runners plus the jobs that GitHub
// assigned, and max-runners). A runner is made for one job with a just-in-time configuration, and GARM destroys its
// VM when GitHub says the job is over: a VM that waited is used once, like one that was made for its job.
//
// No VM that runs a job is touched here. A VM that waits is taken away by GARM itself, which first takes its runner
// away at GitHub, and leaves the VM alone when GitHub refuses (handleScaleDown, in the same file).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

/** What the role wrote in /etc/runner-node/scale-sets.json. */
export type Declared = { project: string; slots: number; idle_vms: number; password_file: string };
/** A scale set as `garm-cli scaleset list` gives it. GARM leaves out a number that is zero. */
export type ScaleSet = { id: number; name: string; enabled?: boolean; min_idle_runners?: number; max_runners?: number };
/** A runner as `garm-cli scaleset runner list` gives it: the state of its VM, and the state of the agent in it. */
export type Runner = { name: string; status?: string; runner_status?: string };
export type Held = { id: number; name: string; idle: number; most: number };

// How long `hold` waits for the ready VMs to go, and for a slot when one is asked for. A job is over in minutes.
const PATIENCE_SECONDS = 900;

/**
 * What each scale set must hold. Every scale set may fill the node. The ready VMs are divided between the scale
 * sets that are enabled, in whole VMs: what does not divide stays a free slot. With `emptied`, none keeps a VM
 * ready and all leave one slot free: the state in which the image is built.
 */
export function wanted(scaleSets: ScaleSet[], declared: Pick<Declared, "slots" | "idle_vms">, emptied = false): Held[] {
    const enabled = scaleSets.filter((each) => each.enabled === true).length;
    return scaleSets.map((each) => ({
        id: each.id,
        name: each.name,
        idle: emptied || each.enabled !== true ? 0 : Math.floor(declared.idle_vms / enabled),
        most: emptied ? Math.max(declared.slots - 1, 0) : declared.slots,
    }));
}

/** A runner that waits for a job or is being made: it holds a slot, and it is not running a job. */
export function waits(runner: Runner): boolean {
    if (["pending_create", "creating"].includes(runner.status ?? "")) return true;
    return runner.status === "running" && ["pending", "installing", "idle"].includes(runner.runner_status ?? "");
}

function declaration(): Declared {
    const read = JSON.parse(readFileSync(process.env.RUNNER_NODE_SCALE_SETS ?? "/etc/runner-node/scale-sets.json", "utf8")) as Declared;
    // Ansible writes a number as a number or as its digits, depending on its version.
    const [slots, idle] = [Number(read.slots), Number(read.idle_vms)];
    if (!Number.isInteger(slots) || !Number.isInteger(idle) || slots < 1 || idle < 0 || idle > slots) throw new Error(`not the slots and the ready VMs of a node: ${JSON.stringify(read)}`);
    return { ...read, slots, idle_vms: idle };
}

/** A command of GARM, as root, whose sign-in is in the home of root whoever called sudo. Its answer, as JSON. */
function garm(...words: string[]): unknown {
    const done = spawnSync("garm-cli", ["--format", "json", ...words], { encoding: "utf8", env: { ...process.env, HOME: "/root", NO_COLOR: "1", TERM: "dumb" } });
    if (done.status !== 0) throw new Error(`garm-cli ${words.join(" ")}: ${(done.stderr || done.stdout || done.error?.message || `it ended with ${done.status ?? done.signal}`).trim()}`);
    try {
        return done.stdout.trim() === "" ? null : JSON.parse(done.stdout);
    } catch {
        return done.stdout;
    }
}

function scaleSets(declared: Declared): ScaleSet[] {
    try {
        return (garm("scaleset", "list") ?? []) as ScaleSet[];
    } catch (first) {
        // The sign-in of root lasts a year (config.toml.j2, time_to_live). The password of the admin renews it, once.
        try {
            garm("profile", "login", "--username", "admin", "--password-file", declared.password_file);
        } catch {
            throw first;
        }
        return (garm("scaleset", "list") ?? []) as ScaleSet[];
    }
}

function change(now: ScaleSet[], then: Held[], check: boolean, say: (line: string) => void): number {
    let changed = 0;
    for (const each of then) {
        const before = now.find((found) => found.id === each.id)!;
        const [idle, most] = [before.min_idle_runners ?? 0, before.max_runners ?? 0];
        if (idle === each.idle && most === each.most) continue;
        if (!check) garm("scaleset", "update", String(each.id), "--min-idle-runners", String(each.idle), "--max-runners", String(each.most));
        say(`runner-node: the scale set ${each.name} ${check ? "would keep" : "keeps"} ${each.idle} VMs ready and makes ${each.most} at most; before, ${idle} and ${most}`);
        changed += 1;
    }
    return changed;
}

/** Makes every scale set what the node declares, or says what that would change. Gives the number of changes. */
export function declare(check = false, say: (line: string) => void = console.log): number {
    const declared = declaration();
    const now = scaleSets(declared);
    return change(now, wanted(now, declared), check, say);
}

/** Whether GARM runs. When it is stopped nothing makes a VM: there is nothing to hold, and nobody to ask. */
export function garmRuns(): boolean {
    return spawnSync("systemctl", ["is-active", "--quiet", "garm.service"]).status === 0;
}

/**
 * Empties the node of VMs that wait: no scale set keeps one ready, and each leaves one slot free. Comes back when
 * every runner that waited at that moment has gone or has taken a job and, with `room`, when a slot is free; fails
 * after a quarter of an hour. `declare` undoes it: call it whether this failed or not.
 *
 * A runner that GARM makes after that moment is made for a job that GitHub assigned, and is not waited for: on a
 * node where jobs never stop coming there is always one of those.
 */
export async function hold(room: boolean, say: (line: string) => void = console.log): Promise<void> {
    const declared = declaration();
    const now = scaleSets(declared);
    change(now, wanted(now, declared, true), false, say);
    const waitingNow = (): string[] => now.flatMap((each) => ((garm("scaleset", "runner", "list", String(each.id)) ?? []) as Runner[]).filter(waits).map((runner) => runner.name));
    const first = waitingNow();
    let waiting = first;
    let vms = 0;
    for (const deadline = Date.now() + PATIENCE_SECONDS * 1000; Date.now() < deadline; await sleep(5000)) {
        waiting = waitingNow().filter((name) => first.includes(name));
        const listed = spawnSync("incus", ["list", "--project", declared.project, "--format", "csv", "--columns", "n"], { encoding: "utf8" });
        if (listed.status !== 0) throw new Error(`incus list --project ${declared.project}: ${listed.stderr.trim()}`);
        vms = listed.stdout.split("\n").filter((line) => line !== "").length;
        if (waiting.length === 0 && (!room || vms < declared.slots)) return;
    }
    throw new Error(`after ${PATIENCE_SECONDS / 60} minutes ${waiting.length} runners still wait for a job (${waiting.join(", ") || "none"}) and ${vms} of the ${declared.slots} slots are taken`);
}

if (import.meta.main) {
    const [mode = "", ...more] = process.argv.slice(2);
    try {
        if (more.length > 0 || !["", "--check", "--replace", "--hold"].includes(mode)) throw new Error("the one option is --check, --replace or --hold");
        if (mode !== "" && mode !== "--check" && !garmRuns()) throw new Error("GARM is not running: sudo systemctl start garm");
        if (mode === "--hold") await hold(false);
        else if (mode === "--replace") {
            try {
                await hold(false);
            } finally {
                declare();
            }
        } else declare(mode === "--check");
    } catch (error) {
        console.error(`runner-node: the scale sets were not changed as asked: ${(error as Error).message}`);
        process.exitCode = 1;
    }
}
