// A job that holds a credential runs no code of the project, and a job that runs code of the project holds none
// (README.md, "How it is made"). A project could otherwise write a command that sends the credential away.
//
// This reads every job of every workflow of .github/workflows: no list of jobs is kept here, so a new job is held on
// its first day. A job holds a credential when it asks a broker, reads a stored secret or the token of the job, or has
// a permission that writes. Each such job must have one of three shapes, told by what it checks out in its workspace:
//
//   the platform    It checks out this repository, at the commit of the workflow, or nothing. Every command it runs is
//                   then ours. Files of the project come beside, by name, or as an artifact. It asks for the
//                   credential last, before the one step that uses it: no step that needs none can see it.
//   the project     It checks out the project and runs its commands. It may hold an identity, and the broker step of
//                   cache/action.yml, which asks for the build cache alone. No secret, no other permission that writes.
//   only read       It checks out the project and runs no command at all: its steps are actions, and mise installs
//                   nothing of the project. It may have permissions that write. No broker, no secret.
//
// What it does not prove: that the brokers give the identity of a job of the second shape the cache and nothing more
// (that is decided in cocreiamo/organization); what an action of others does with the workspace (CodeQL builds some
// languages); that a command of ours never starts a file of the project that it was given.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const root = join(import.meta.dirname, "..");
const folder = join(root, ".github/workflows");

interface Step { id?: string; name?: string; uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, unknown>; "working-directory"?: string }
interface Job { uses?: string; permissions?: Record<string, string>; steps?: Step[] }

/** The actions that ask one of our two brokers for a credential. A job with an identity and none of them is refused below. */
const BROKERS = ["cf-contrib/cloudflare-sts@", "octo-sts/action@"];
/** The one credential that a job running code of the project may ask for: the build cache of its own repository. */
const CACHE_SCOPE = /^project:cache-/;
const MISE = "$/.github/actions/mise";

const mentionsStored = (thing: unknown) => /\bsecrets\.\w|\bgithub\.token\b/.test(JSON.stringify(thing));
/** A step that asks GitHub itself for the identity token of the job, and uses it at once: no later step is given it. */
const readsIdentity = (step: Step) => /\bgetIDToken\b|\bACTIONS_ID_TOKEN_REQUEST_(?:TOKEN|URL)\b/.test(JSON.stringify(step));

/** The steps of an action of this repository, which a workflow names `$/<folder>`; nothing for an action of others. */
function ownSteps(uses: string | undefined): Step[] | undefined {
    if (!uses?.startsWith("$/")) return undefined;
    const path = join(root, uses.slice(2), "action.yml");
    assert.ok(existsSync(path), `${uses} names no action of this repository: ${path} is not there`);
    return (parse(readFileSync(path, "utf8")) as { runs: { steps: Step[] } }).runs.steps;
}

/** The steps that ask a broker, of the job itself or inside an action of this repository. */
const brokerSteps = (step: Step): Step[] => (BROKERS.some((broker) => step.uses?.startsWith(broker)) ? [step] : (ownSteps(step.uses) ?? []).flatMap(brokerSteps));

/** Every job that has steps, in every workflow. A job that calls a workflow has none: its jobs are read in that file. */
function jobs(): { where: string; job: Job; steps: Step[] }[] {
    const files = readdirSync(folder).filter((name) => /\.ya?ml$/.test(name)).sort();
    assert.ok(files.length > 0, `${folder} holds no workflow`);
    return files.flatMap((file) => {
        const workflow = parse(readFileSync(join(folder, file), "utf8")) as { jobs?: Record<string, Job> };
        assert.ok(workflow.jobs && Object.keys(workflow.jobs).length > 0, `${file} has no job`);
        return Object.entries(workflow.jobs).flatMap(([name, job]) => (job.steps === undefined ? [] : [{ where: `.github/workflows/${file}, job ${name}`, job, steps: job.steps }]));
    });
}

/** What makes the job a holder of a credential, in words; nothing when it holds none. */
function held(job: Job, steps: Step[]): string[] {
    const writes = Object.entries(job.permissions ?? {}).filter(([, access]) => access === "write").map(([permission]) => `${permission}: write`);
    return [...writes, ...(steps.some((step) => brokerSteps(step).length > 0) ? ["asks a broker"] : []), ...(mentionsStored(job) ? ["reads a stored secret or the token of the job"] : [])];
}

type Checkout = "the platform" | "the project" | "files beside";

/** What a checkout step brings, and where; a failure when it is none of the three we know. */
function checkedOut(step: Step, where: string): Checkout {
    const { repository, ref, path, "sparse-checkout": files, "sparse-checkout-cone-mode": cone } = step.with ?? {};
    if (repository === "${{ job.workflow_repository }}" && ref === "${{ job.workflow_sha }}" && path === undefined) return "the platform";
    if (repository === undefined && path === undefined) return "the project";
    if (repository === undefined && typeof path === "string" && typeof files === "string" && files.trim() !== "" && cone === false) return "files beside";
    return assert.fail(`${where}: a checkout that is not one of the three that a job with a credential may have. Write \`repository: \${{ job.workflow_repository }}\` with \`ref: \${{ job.workflow_sha }}\` for the platform, or \`path:\` with \`sparse-checkout:\` and \`sparse-checkout-cone-mode: false\` for named files of the project`);
}

const called = (step: Step, index: number) => `step ${index + 1} (${step.name ?? step.id ?? step.uses ?? step.run})`;

const holders = jobs().map((each) => ({ ...each, why: held(each.job, each.steps) })).filter(({ why }) => why.length > 0);

test("the workflows have jobs that hold a credential: finding none would mean that this test reads nothing", () => {
    assert.ok(holders.length > 0, "no job of .github/workflows asks a broker, reads a secret or has a permission that writes");
});

for (const { where, job, steps, why } of holders) {
    test(`${where} (${why.join(", ")}) has one of the shapes that keep a credential from the code of the project`, () => {
        const text = JSON.stringify(job);
        for (const step of steps) {
            // In a called workflow `./` is the workspace: an action there is a file of the project.
            assert.ok(!step.uses?.startsWith("./"), `${where}: \`uses: ${step.uses}\` runs an action from the workspace. Name an action of the platform as \`$/<folder>\``);
        }
        const checkouts = steps.filter((step) => step.uses?.startsWith("actions/checkout@")).map((step) => checkedOut(step, where));
        const inWorkspace = checkouts.filter((each) => each !== "files beside");
        assert.ok(inWorkspace.length <= 1, `${where}: ${inWorkspace.join(" and ")} are both checked out in the workspace. Keep one`);
        const asks = steps.map((step) => brokerSteps(step).length > 0);

        if (inWorkspace[0] !== "the project") {
            // The platform, or nothing: every command is ours.
            for (const step of steps) assert.equal(step["working-directory"], undefined, `${where}: ${called(step, steps.indexOf(step))} runs in another folder than the platform. Take \`working-directory\` away, and give the command the path it needs`);
            const takes = steps.map((step, index) => asks[index]! || mentionsStored(step) || readsIdentity(step));
            const first = takes.indexOf(true);
            if (job.permissions?.["id-token"] === "write") {
                assert.ok(asks.includes(true) || steps.some(readsIdentity), `${where}: the job has an identity (\`id-token: write\`), and no step asks a broker that this test knows or asks GitHub for the token itself. Take the permission away, or add the action that asks to BROKERS in lifecycle/credentials.test.ts`);
            }
            if (first === -1) return;
            const last = steps.length - 1;
            assert.ok(!asks[last], `${where}: ${called(steps[last]!, last)} asks for a credential that no step uses. Take it away`);
            for (let index = first; index < last; index++) {
                assert.ok(asks[index], `${where}: ${called(steps[index]!, index)} ${index === first ? "reads a secret or the identity of the job before the last step" : "runs after the credential was given and is not the step that uses it"}. A credential is asked last: only steps that ask a broker, then the one step that does the work. Move the others above the first of them`);
            }
            return;
        }

        if (steps.some((step) => step.run !== undefined)) {
            // The project, and its commands run.
            const more = Object.entries(job.permissions ?? {}).filter(([permission, access]) => access === "write" && permission !== "id-token").map(([permission]) => permission);
            assert.deepEqual(more, [], `${where}: the job runs commands in a checkout of the project with \`${more.join(", ")}: write\`. Move the work that needs it to a job that checks out the platform (\`repository: \${{ job.workflow_repository }}\`)`);
            assert.ok(!mentionsStored(job), `${where}: the job runs commands in a checkout of the project and reads a stored secret or the token of the job. Move that step to a job that checks out the platform`);
            for (const step of steps.flatMap(brokerSteps)) {
                assert.match(String(step.with?.scopes ?? ""), CACHE_SCOPE, `${where}: the job runs commands in a checkout of the project and asks a broker for \`${String(step.with?.scopes ?? step.with?.identity)}\`. Such a job gets the build cache alone, through \`uses: $/cache\``);
            }
            return;
        }

        // The project, only read: actions, and no command.
        assert.ok(!asks.includes(true), `${where}: the job checks out the project and asks a broker. Check out the platform instead (\`repository: \${{ job.workflow_repository }}\`), and bring the files of the project beside it by name`);
        assert.doesNotMatch(text, /\bsecrets\.\w/, `${where}: the job checks out the project and reads a stored secret. Check out the platform instead, and bring the files of the project beside it by name`);
        for (const step of steps.filter((each) => each.uses === MISE)) {
            assert.equal(step.with?.install, false, `${where}: mise installs the tools that the project names, and so runs what its mise.toml says. Write \`install: false\` under \`with:\``);
        }
    });
}
