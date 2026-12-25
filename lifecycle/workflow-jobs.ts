// The jobs of the workflows of this repository, as they are written, and what each holds. Two tests read them the
// same way, so that they cannot disagree on what a credential is: credentials.test.ts (a job that holds a credential
// runs no code of the project) and runner.test.ts (where a job runs). No list of jobs is kept: a new job is read on
// its first day.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

const root = join(import.meta.dirname, "..");
const folder = join(root, ".github/workflows");

export interface Step { id?: string; name?: string; uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, unknown>; "working-directory"?: string }
export interface Job { uses?: string; if?: string; "runs-on"?: unknown; container?: unknown; services?: unknown; permissions?: Record<string, string>; steps?: Step[] }

/** The actions that ask one of our two brokers for a credential. A job with an identity and none of them is refused in credentials.test.ts. */
const BROKERS = ["cf-contrib/cloudflare-sts@", "octo-sts/action@"];
/** The one credential that a job running code of the project may ask for: the build cache of its own repository. */
export const CACHE_SCOPE = /^project:cache-/;

export const mentionsStored = (thing: unknown) => /\bsecrets\.\w|\bgithub\.token\b/.test(JSON.stringify(thing));
/** The action that signs what a job made: it asks GitHub for the identity token of the job itself, and its file does not show it. */
const SIGNERS = ["actions/attest-build-provenance@"];
/** A step that asks GitHub itself for the identity token of the job, and uses it at once: no later step is given it. */
export const readsIdentity = (step: Step) => /\bgetIDToken\b|\bACTIONS_ID_TOKEN_REQUEST_(?:TOKEN|URL)\b/.test(JSON.stringify(step)) || SIGNERS.some((signer) => step.uses?.startsWith(signer));

/** The steps of an action of this repository, which a workflow names `$/<folder>`; nothing for an action of others. */
function ownSteps(uses: string | undefined): Step[] | undefined {
    if (!uses?.startsWith("$/")) return undefined;
    const path = join(root, uses.slice(2), "action.yml");
    assert.ok(existsSync(path), `${uses} names no action of this repository: ${path} is not there`);
    return (parse(readFileSync(path, "utf8")) as { runs: { steps: Step[] } }).runs.steps;
}

/** The steps that ask a broker, of the job itself or inside an action of this repository. */
export const brokerSteps = (step: Step): Step[] => (BROKERS.some((broker) => step.uses?.startsWith(broker)) ? [step] : (ownSteps(step.uses) ?? []).flatMap(brokerSteps));

/** Every job that has steps, in every workflow. A job that calls a workflow has none: its jobs are read in that file. */
export function jobs(): { where: string; job: Job; steps: Step[] }[] {
    const files = readdirSync(folder).filter((name) => /\.ya?ml$/.test(name)).sort();
    assert.ok(files.length > 0, `${folder} holds no workflow`);
    return files.flatMap((file) => {
        const workflow = parse(readFileSync(join(folder, file), "utf8")) as { jobs?: Record<string, Job> };
        assert.ok(workflow.jobs && Object.keys(workflow.jobs).length > 0, `${file} has no job`);
        return Object.entries(workflow.jobs).flatMap(([name, job]) => (job.steps === undefined ? [] : [{ where: `.github/workflows/${file}, job ${name}`, job, steps: job.steps }]));
    });
}

/** What makes the job a holder of a credential, in words; nothing when it holds none. */
export function held(job: Job, steps: Step[]): string[] {
    const writes = Object.entries(job.permissions ?? {}).filter(([, access]) => access === "write").map(([permission]) => `${permission}: write`);
    return [...writes, ...(steps.some((step) => brokerSteps(step).length > 0) ? ["asks a broker"] : []), ...(mentionsStored(job) ? ["reads a stored secret or the token of the job"] : [])];
}
