// On main, Atmos applies the plan that the pull request showed, and stops when what is online is no longer what that
// plan started from. That is also what it finds when the plan was applied already and somebody runs the job again:
// then nothing is left to do, and the run must not look like a failure.

/** What Atmos writes when the reviewed plan no longer fits what is online. */
const STALE = "stored plan differs from current state";

/** How `atmos terraform deploy` ended, and what it wrote. */
export interface Deploy { status: number; output: string }

/** What a plan made now would change, as `look` of look.ts reads it from the plan: empty when nothing. It throws when it cannot plan. */
export type PlanAgain = () => readonly unknown[];

/**
 * What a deploy did. The reviewed plan was applied before only when Atmos refused it as stale and a plan made now
 * finds nothing to change: with anything else, a deploy that did not end well failed. The new plan is made only when
 * it can change the answer. How that plan ended is not asked: Atmos ends a plan with changes as one without.
 */
export function outcomeOf(deploy: Deploy, planAgain: PlanAgain): "applied" | "applied before" | "failed" {
    if (deploy.status === 0) return "applied";
    if (!deploy.output.includes(STALE)) return "failed";
    return planAgain().length === 0 ? "applied before" : "failed";
}
