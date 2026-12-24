// What GitHub answered on 2026-12-24, in three runs of this repository, to a job that asked for its identity token
// from inside a called workflow. These are the claims as the runs printed them, nothing changed. The workflows of
// that day called verify.yml and a workflow of the branch, claims.yml; the branch is gone, the runs are the record.
//
// When GitHub is seen to answer another way, and the brokers were read again, record the new answers here with the
// date and the address of the run, and correct claims.ts with them.
import type { Call } from "./claims.ts";

/** One answer: how the workflow was called, in which run, and the claims that the job got. */
export interface Recorded {
    /** The address of the run. */
    run: string;
    /** The name of the job in that run. */
    job: string;
    call: Call;
    /** The ref that the run itself was on. */
    ref: string;
    /** For a call by tag: the commit that the tag names. */
    commitOfTag?: string;
    claims: Record<string, string>;
}

const BRANCH = "refs/heads/experiment/claims-of-called-workflows";
const OF_THE_BRANCH = "c19c983bf6d9fb48c7467c23a4cf625e4c2d97a2";
const OF_V7_1_0 = "8b18f96e18f07f8745dd95c2a3ef0bed39e1cc9d";
/** What every one of them had, whatever the call. */
const everyTime = {
    workflow_sha: OF_THE_BRANCH,
    ref: BRANCH,
    ref_type: "branch",
    sha: OF_THE_BRANCH,
    event_name: "push",
    repository: "cocreiamo/platform",
    repository_visibility: "public",
    runner_environment: "github-hosted",
    sub: `repo:cocreiamo@220197847/platform@1496886108:ref:${BRANCH}`,
    iss: "https://token.actions.githubusercontent.com",
};

export const RECORDED_ON = "2026-12-24";

export const recorded: Recorded[] = [
    {
        run: "https://github.com/cocreiamo/platform/actions/runs/51625772276",
        job: "direct / Verify",
        call: { job: "direct", repository: "cocreiamo/platform", file: "verify.yml", by: "tag", at: "v7.1.0" },
        ref: BRANCH,
        commitOfTag: OF_V7_1_0,
        claims: {
            job_workflow_ref: "cocreiamo/platform/.github/workflows/verify.yml@refs/tags/v7.1.0",
            job_workflow_sha: OF_V7_1_0,
            workflow_ref: `cocreiamo/platform/.github/workflows/4-release-by-tag.yml@${BRANCH}`,
            ...everyTime,
        },
    },
    {
        // The same run, one call deeper: lifecycle.yml by the tag, which calls its own verify.yml. The claim names the
        // inner workflow, at the tag. The weekly workflow does not ask this one.
        run: "https://github.com/cocreiamo/platform/actions/runs/51625772276",
        job: "nested / verify / Verify",
        call: { job: "nested", repository: "cocreiamo/platform", file: "verify.yml", by: "tag", at: "v7.1.0" },
        ref: BRANCH,
        commitOfTag: OF_V7_1_0,
        claims: {
            job_workflow_ref: "cocreiamo/platform/.github/workflows/verify.yml@refs/tags/v7.1.0",
            job_workflow_sha: OF_V7_1_0,
            workflow_ref: `cocreiamo/platform/.github/workflows/4-release-by-tag.yml@${BRANCH}`,
            ...everyTime,
        },
    },
    {
        // lifecycle.yml by the commit, which calls its own verify.yml.
        run: "https://github.com/cocreiamo/platform/actions/runs/51625772492",
        job: "nested / verify / Verify",
        call: { job: "nested", repository: "cocreiamo/platform", file: "verify.yml", by: "commit", at: OF_V7_1_0 },
        ref: BRANCH,
        claims: {
            job_workflow_ref: `cocreiamo/platform/.github/workflows/verify.yml@${OF_V7_1_0}`,
            job_workflow_sha: OF_V7_1_0,
            workflow_ref: `cocreiamo/platform/.github/workflows/5-release-by-commit.yml@${BRANCH}`,
            ...everyTime,
        },
    },
    {
        run: "https://github.com/cocreiamo/platform/actions/runs/51625772137",
        job: "direct / claims",
        call: { job: "direct", repository: "cocreiamo/platform", file: "claims.yml", by: "branch", at: "experiment/claims-of-called-workflows" },
        ref: BRANCH,
        claims: {
            job_workflow_ref: `cocreiamo/platform/.github/workflows/claims.yml@${BRANCH}`,
            job_workflow_sha: OF_THE_BRANCH,
            workflow_ref: `cocreiamo/platform/.github/workflows/3-by-branch.yml@${BRANCH}`,
            ...everyTime,
        },
    },
];
