// The wait of github_side.ts for an empty project, apart from it so that unit.test.ts can prove it with no node.
import { setTimeout as sleep } from "node:timers/promises";

/**
 * Comes back when the project holds no VM. `hold` of scale-sets.ts comes back when GARM has taken the runners that
 * waited off its list; GARM destroys their VMs after that, one by one. A VM that is still there after `seconds`
 * was not waiting: it is named, and the test does not start.
 */
export async function untilEmpty(project: string, vms: () => Promise<string[]>, seconds: number, pauseMs = 3000): Promise<void> {
    let left: string[] = [];
    for (const deadline = Date.now() + seconds * 1000; ; await sleep(pauseMs)) {
        left = await vms();
        if (left.length === 0) return;
        if (Date.now() >= deadline) break;
    }
    throw new Error(`after ${seconds} seconds the project ${project} still holds ${left.length} VM${left.length === 1 ? "" : "s"} (${left.join(", ")}): the VMs that waited for a job are destroyed in a minute or two, so ${left.length === 1 ? "this one runs" : "these run"} a job. Run the test when no job is running`);
}
