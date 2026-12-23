// On main, Atmos applies the plan that the pull request showed, and stops when what is online is no longer what that
// plan started from. That is also what it finds when the plan was applied already and somebody runs the job again:
// then nothing is left to do, and the run must not look like a failure.

/** What Atmos writes when the reviewed plan no longer fits what is online. */
const STALE = "stored plan differs from current state";

/** How `atmos terraform deploy` ended, and what it wrote. */
export interface Deploy { status: number; output: string }

/** How `tofu plan -detailed-exitcode` ends: 0 with nothing to change, 2 with changes, 1 when it could not plan. */
export type PlanAgain = () => number;

/**
 * What a deploy did. The reviewed plan was applied before only when Atmos refused it as stale and a plan made now
 * finds nothing to change: with anything else, a deploy that did not end well failed. The new plan is made only when
 * it can change the answer.
 */
export function outcomeOf(deploy: Deploy, planAgain: PlanAgain): "applied" | "applied before" | "failed" {
    if (deploy.status === 0) return "applied";
    if (!deploy.output.includes(STALE)) return "failed";
    return planAgain() === 0 ? "applied before" : "failed";
}
