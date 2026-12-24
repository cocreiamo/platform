// The claims that GitHub writes in the identity token of a job of a called workflow, as our brokers rely on them:
// which workflow the job is of and at which ref, the ref of the run, whether the repository is public, whose the
// runner is. Here is what each must look like for each way of calling, learnt from the runs of recorded.ts, and what
// to say when an answer differs. ask-claims.yml asks every week; compare.ts gives the answers to this file.
//
// It imports nothing that `npm ci` brings: the job that compares installs Node and nothing else.

/** The claims that are compared. tell-claims.yml names the same ones: a release keeps its own list. */
export const NAMES = ["job_workflow_ref", "job_workflow_sha", "ref", "repository_visibility", "runner_environment"] as const;
type Name = (typeof NAMES)[number];

/** One call of a workflow: the job that calls, what it calls, and by what. */
export interface Call {
    job: string;
    /** The repository of the called workflow, as `uses:` names it. */
    repository: string;
    /** The file of the called workflow, in .github/workflows. */
    file: string;
    by: "tag" | "commit" | "branch";
    /** The tag, the commit or the branch, with no `refs/…` before it. */
    at: string;
}

export const TOLD_BY = "tell-claims.yml";
const isCommit = (ref: string) => /^[0-9a-f]{40}$/.test(ref);
const isVersion = (ref: string) => /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(ref);

/** Every job of a workflow that calls tell-claims.yml, read from its text: a call added there is compared too. */
export function callsIn(workflow: string): Call[] {
    const calls: Call[] = [];
    let job = "";
    for (const line of workflow.split("\n")) {
        job = /^ {2}([\w-]+):\s*(?:#.*)?$/.exec(line)?.[1] ?? job;
        const found = /^\s+uses:\s*([^\s/]+\/[^\s/]+)\/\.github\/workflows\/([^\s@]+)@(\S+)/.exec(line);
        if (!found || found[2] !== TOLD_BY) continue;
        const ref = found[3]!;
        const at = ref.replace(/^refs\/(?:heads|tags)\//, "");
        const by = isCommit(ref) ? "commit" : ref.startsWith("refs/tags/") || (isVersion(ref) && !ref.startsWith("refs/heads/")) ? "tag" : "branch";
        calls.push({ job, repository: found[1]!, file: found[2]!, by, at });
    }
    return calls;
}

/** What each claim of a job of that call must be: a text, or for a commit that only the day knows, 40 characters. */
export function expected(call: Call, ref: string, commitOfTag?: string): Record<Name, string | RegExp> {
    const workflow = `${call.repository}/.github/workflows/${call.file}`;
    const of = {
        tag: { job_workflow_ref: `${workflow}@refs/tags/${call.at}`, job_workflow_sha: commitOfTag ?? "the commit of the tag, which nobody gave" },
        commit: { job_workflow_ref: `${workflow}@${call.at}`, job_workflow_sha: call.at },
        branch: { job_workflow_ref: `${workflow}@refs/heads/${call.at}`, job_workflow_sha: /^[0-9a-f]{40}$/ },
    }[call.by];
    return { ...of, ref, repository_visibility: "public", runner_environment: "github-hosted" };
}

/** Where the claims of one job differ from what they must be, one line each; nothing when they are as recorded. */
export function differences(call: Call, claims: Record<string, unknown>, ref: string, commitOfTag?: string): string[] {
    return Object.entries(expected(call, ref, commitOfTag)).flatMap(([name, wanted]) => {
        const got = claims[name];
        if (typeof got !== "string") return [`${call.job}, called by ${call.by}: \`${name}\` is not in the answer`];
        if (typeof wanted === "string" ? got === wanted : wanted.test(got)) return [];
        return [`${call.job}, called by ${call.by}: \`${name}\` is \`${got}\`, and was ${typeof wanted === "string" ? `\`${wanted}\`` : "a commit of 40 characters"}`];
    });
}

/** What a job that `needs` the calls is given of each: `toJSON(needs)` of GitHub. */
export type Answers = Record<string, { result?: string; outputs?: { claims?: string } } | undefined>;

/** The newest release of the repository, and whether it holds tell-claims.yml. */
export interface Newest { tag: string; holdsIt: boolean }

/** The job to add to ask-claims.yml once a release holds tell-claims.yml, as text. */
export const byTagJob = (repository: string, tag: string) =>
    `  by-tag:\n    permissions:\n      id-token: write\n    uses: ${repository}/.github/workflows/${TOLD_BY}@${tag} # zizmor: ignore[unpinned-uses] the call by a tag is what is asked\n`;

export interface Verdict {
    /** What must stop the run, one line each. */
    wrong: string[];
    /** What a reader must know of a run that passes: what was not asked, and why. */
    notes: string[];
}

/**
 * Compares the answer of every call with what was recorded, and says what to do about the call by tag.
 * `commitOf` gives the commit that a tag names. Not answered is never "as recorded".
 */
export function verdict(calls: Call[], answers: Answers, ref: string, newest: Newest, commitOf: (tag: string) => string): Verdict {
    const wrong: string[] = [];
    const notes: string[] = [];
    for (const by of ["commit", "branch"] as const) {
        if (!calls.some((call) => call.by === by)) wrong.push(`ask-claims.yml has no job that calls ${TOLD_BY} by a ${by}: write it again`);
    }
    for (const call of calls) {
        const answer = answers[call.job];
        if (answer?.result !== "success" || !answer.outputs?.claims) {
            const why = answer === undefined ? "the job compare does not need it: name it in `needs` of that job" : answer.result === "success" ? "it ended well and gave no claims: read its log" : `it ended with ${answer.result}: read its log`;
            wrong.push(`${call.job}, called by ${call.by}: no answer, ${why}`);
            continue;
        }
        let claims: Record<string, unknown>;
        try {
            claims = JSON.parse(answer.outputs.claims) as Record<string, unknown>;
        } catch {
            wrong.push(`${call.job}, called by ${call.by}: the answer is not JSON`);
            continue;
        }
        wrong.push(...differences(call, claims, ref, call.by === "tag" ? commitOf(call.at) : undefined));
    }
    const byTag = calls.filter((call) => call.by === "tag");
    const repository = calls[0]?.repository ?? "<owner>/<repository>";
    if (byTag.length === 0 && newest.holdsIt) {
        wrong.push(`The release ${newest.tag} holds ${TOLD_BY}, and ask-claims.yml does not call it by a tag yet. Add this job to .github/workflows/ask-claims.yml, and \`by-tag\` to \`needs\` of the job compare:\n${byTagJob(repository, newest.tag)}`);
    } else if (byTag.length === 0) {
        notes.push(`The call by a tag was NOT asked: no release holds ${TOLD_BY} yet (the newest is ${newest.tag}). From the first release that holds it, this job fails and gives the job to add.`);
    } else if (!byTag.some((call) => call.at === newest.tag)) {
        notes.push(`The call by a tag asks ${byTag.map((call) => call.at).join(", ")}, and the newest release is ${newest.tag}: any release that holds ${TOLD_BY} gives the same answer.`);
    }
    return { wrong, notes };
}
