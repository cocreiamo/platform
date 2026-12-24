// Follows the releases of this repository: asks for the newest release tag and, when it is newer than what this
// node is, applies it with the bootstrap of that release. The same path as an apply by hand, with nobody in between.
//
// The role runner_node installs it with a weekly timer that is OFF. An admin turns it on after reading README.md,
// "Following the releases": it runs as root what the newest tag holds, and no person reads that first.
//
//   sudo systemctl enable --now runner-node-follow.timer     on
//   sudo systemctl disable --now runner-node-follow.timer    off
//   sudo systemctl start runner-node-follow.service          once, now
//   sudo journalctl -u runner-node-follow.service            what it did
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const repository = process.env.RUNNER_NODE_REPOSITORY ?? "https://github.com/cocreiamo/platform.git";
const applied = "/var/lib/runner-node/applied-version";
const release = /^v(\d+)\.(\d+)\.(\d+)$/;

/** The three numbers of a release tag, or nothing for a name that is not one. */
export function numbers(tag: string): [number, number, number] | undefined {
    const found = release.exec(tag);
    return found ? [Number(found[1]), Number(found[2]), Number(found[3])] : undefined;
}

/** Below zero when the first release is older than the second. */
export function compare(first: string, second: string): number {
    const [a, b] = [numbers(first), numbers(second)];
    if (!a || !b) throw new Error(`not two release tags: ${first}, ${second}`);
    return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** The newest release among the lines of `git ls-remote --tags --refs`. Tags that are not vN.N.N are not releases. */
export function newestRelease(lsRemote: string): string | undefined {
    const tags = lsRemote.split("\n").map((line) => line.split("\t")[1]?.replace("refs/tags/", "") ?? "").filter((tag) => numbers(tag));
    return tags.sort(compare).at(-1);
}

/** The release to apply, or nothing: only forward, and never from a version that is not a release to an older one by mistake. */
export function toApply(newest: string | undefined, now: string): string | undefined {
    if (newest === undefined) return undefined;
    return numbers(now) === undefined || compare(now, newest) < 0 ? newest : undefined;
}

function main(): number {
    const say = (words: string): void => console.log(`runner-node follow: ${words}`);
    const listed = spawnSync("git", ["ls-remote", "--tags", "--refs", repository, "v*"], { encoding: "utf8" });
    if (listed.status !== 0) {
        say(`the repository did not answer: ${listed.stderr.trim()}`);
        return 1;
    }
    const now = existsSync(applied) ? readFileSync(applied, "utf8").trim() : "";
    const next = toApply(newestRelease(listed.stdout), now);
    if (next === undefined) {
        say(`nothing newer than ${now || "what is here"}`);
        return 0;
    }
    say(`${next} is newer than ${now || "what is here"}: applying it`);
    const folder = mkdtempSync(join(tmpdir(), "runner-node-follow-"));
    try {
        // The bootstrap of that release, taken from the tag itself, then run as README.md says to run it.
        const fetched = spawnSync("git", ["clone", "--quiet", "--depth", "1", "--branch", next, repository, folder], { stdio: "inherit" });
        if (fetched.status !== 0) return 1;
        const done = spawnSync("bash", [join(folder, "runner-node", "bootstrap.sh"), next], { stdio: "inherit" });
        if (done.status !== 0) {
            say(`the apply of ${next} FAILED; the node is as far as it got`);
            return 1;
        }
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
    const checked = spawnSync("/usr/local/bin/node", ["/var/lib/runner-node/checkout/runner-node/acceptance/host_side.ts"], { stdio: "inherit", env: { ...process.env, NO_COLOR: "1" } });
    say(checked.status === 0 ? `${next} is applied, and the tests of the host side pass` : `${next} is applied, and the tests of the host side FAIL`);
    return checked.status === 0 ? 0 : 1;
}

if (import.meta.main) process.exitCode = main();
