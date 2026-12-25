// The rules of the node that are arithmetic, said once more beside the tests. The role applies them in Ansible; the
// tests of the host side compare the node with what these say, and unit.test.ts proves these from fixtures.

const MIB = 1024n * 1024n;

/** The free bytes that `df --block-size=1 --output=avail <folder>` printed: a heading, then one number. */
export function freeBytesOfDf(output: string): number {
    const words = output.split(/\s+/).filter((word) => word !== "");
    if (words.length !== 2 || words[0] !== "Avail" || !/^\d+$/.test(words[1]!)) throw new Error(`not the output of df --block-size=1 --output=avail for one folder: ${JSON.stringify(output)}`);
    return Number(words[1]);
}

/** The size of the storage of the jobs: a share of the free space, down to a whole MiB. Integers alone. */
export function poolBytes(freeBytes: number, sharePercent: number): number {
    if (!Number.isInteger(sharePercent) || sharePercent < 1 || sharePercent > 99) throw new Error(`the share must be between 1 and 99 percent, not ${sharePercent}`);
    const size = Number(BigInt(freeBytes) * BigInt(sharePercent) / 100n / MIB * MIB);
    if (size < 20 * 1024 ** 3) throw new Error(`${sharePercent}% of the ${freeBytes} free bytes is under 20 GiB: too small for the image and one job`);
    return size;
}

/**
 * The memory that a node needs, in MiB: every slot with its VM full, the cache of ZFS at its cap, and 2 GiB for the
 * node itself. The apply refuses a machine that has less (tasks/preflight.yml). A VM that waits for a job counts as
 * a full one: it may get a job at any moment.
 */
export function memoryNeededMib(slots: number, vmMemoryMib: number, zfsArcMaxMib: number): number {
    return slots * vmMemoryMib + zfsArcMaxMib + 2048;
}

/** A release of the runner agent, as the API of GitHub lists it (GET /repos/actions/runner/releases). */
export type AgentRelease = { tag_name: string; published_at: string; draft: boolean; prerelease: boolean };

function numbers(tag: string): number[] {
    const found = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag);
    if (!found) throw new Error(`not a version of the runner agent: ${tag}`);
    return found.slice(1).map(Number);
}

/**
 * For how many whole days the pinned agent has had a newer one. Zero while it is the newest.
 *
 * GitHub gives no job to an agent 63 days after a newer version became available; the clock starts at the FIRST
 * release after the pinned one, not at the newest. The day of the release stands for the day it became available:
 * GitHub says the two can differ, and tells the real one only to who is signed in.
 */
export function agentDaysBehind(releases: AgentRelease[], pinned: string, now: Date): number {
    const mine = numbers(pinned);
    const newer = releases.filter((each) => !each.draft && !each.prerelease).filter((each) => {
        const theirs = numbers(each.tag_name);
        return theirs[0]! - mine[0]! > 0 || (theirs[0] === mine[0] && (theirs[1]! - mine[1]! > 0 || (theirs[1] === mine[1] && theirs[2]! > mine[2]!)));
    });
    if (newer.length === 0) return 0;
    const first = Math.min(...newer.map((each) => Date.parse(each.published_at)));
    return Math.floor((now.getTime() - first) / 86_400_000);
}

/** The one line that the tests and the apply say when the pinned agent is too far behind. */
export function agentTooOld(pinned: string, daysBehind: number, allowed: number): string {
    return `the pinned runner agent ${pinned} has had a newer one for ${daysBehind} days, more than the ${allowed} allowed, and GitHub gives it no job after 63: apply a newer release of this repository`;
}
