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
        // inner workflow, at the tag. The weekly workflow asks this form through relay-claims.yml, by a commit and
        // by a branch; by a tag from the first release that holds relay-claims.yml.
        run: "https://github.com/cocreiamo/platform/actions/runs/51625772276",
        job: "nested / verify / Verify",
        call: { job: "nested", repository: "cocreiamo/platform", file: "verify.yml", through: "lifecycle.yml", by: "tag", at: "v7.1.0" },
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
        call: { job: "nested", repository: "cocreiamo/platform", file: "verify.yml", through: "lifecycle.yml", by: "commit", at: OF_V7_1_0 },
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

/**
 * NOT an answer of GitHub: no run has asked this one yet. It is what the job `by-tag` of ask-claims.yml must answer,
 * written from the recorded call of verify.yml by the tag v7.1.0. v8.1.0 is the first release that holds
 * tell-claims.yml, and this is the commit that the tag names. Each week the comparison asks git for the commit of the
 * tag that ask-claims.yml names, so a newer tag there needs no change here. When a run has answered, record it above.
 */
export const EXPECTED_OF_V8_1_0 = {
    commit: "fee0087936ba0dc69c5eab0be8a3192e787ad964",
    claims: {
        job_workflow_ref: "cocreiamo/platform/.github/workflows/tell-claims.yml@refs/tags/v8.1.0",
        job_workflow_sha: "fee0087936ba0dc69c5eab0be8a3192e787ad964",
        ref: "refs/heads/main",
        repository_visibility: "public",
        runner_environment: "github-hosted",
    },
};
