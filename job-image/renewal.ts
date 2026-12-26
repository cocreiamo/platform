// `mise run job-image:renew`: writes in verify.yml the line of the image of a job that was published and proved for
// the files of main, on a branch of its own, and opens its pull request. Until that line is on main,
// `mise run release:platform` refuses a release (release/asked.ts).
//
// publish-job-image.yml publishes the image when an input changes on main, and proves it in the same run: its job
// `prove` is named after the digest and the files that it proved. So this reads the jobs of the runs on main, and
// starts a run when none published the files of main. It writes nothing for an image whose proof did not end green,
// whose provenance is not this repository's, or whose files are no longer those of main.
//
// It does not send the pull request to the merge queue (`mise run merge` does, as for any other), and it never releases.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Failure } from "../lib/task.ts";
import { until, type Patience } from "../lib/until.ts";
import { IMAGE, imageOf, INPUTS, keyOfMise, lineFor } from "./job-image.ts";

export interface Programs {
    /** Runs git in the repository and gives what it wrote, trimmed. It throws when git fails. */
    git: (args: string[]) => string;
    /** Runs gh in the repository. A failure is an answer: what it wrote comes back with it. */
    gh: (args: string[]) => { status: number; output: string };
    /** Tells the person something while the command goes on. */
    tell: (line: string) => void;
}

const REPOSITORY = "cocreiamo/platform";
const WORKFLOW = "publish-job-image.yml";
const VERIFY = ".github/workflows/verify.yml";

interface Run { databaseId: number; status: string; url: string }

/** The digest and the files that a job of publish-job-image.yml proved, read from its name; nothing for another job. */
export function proofOf(name: string): { digest: string; inputs: string } | undefined {
    const [, digest, inputs] = /^Prove (sha256:[0-9a-f]{64}) built from (inputs-[0-9a-f]{16}) \//.exec(name) ?? [];
    return digest === undefined || inputs === undefined ? undefined : { digest, inputs };
}

/** Does it, and gives the line that says what was done. `patience` is how long a run of the workflow gets to end. */
export async function renew({ git, gh, tell }: Programs, { root = process.cwd(), patience = { seconds: 3600, pause: 30_000 }, today = new Date() }: { root?: string; patience?: Patience; today?: Date } = {}): Promise<string> {
    const key = keyOfMise(today);
    if (key !== undefined) tell(key);

    git(["fetch", "--quiet", "origin", "main"]);
    const head = git(["rev-parse", "HEAD"]);
    const main = git(["rev-parse", "origin/main"]);
    if (head !== main) throw new Failure(`This checkout is at ${head.slice(0, 7)} and main at ${main.slice(0, 7)}: the line names the image of the files of main. Run \`git switch main && git pull --ff-only\`, then this again`);
    const unfinished = git(["diff", "--name-only", "HEAD"]).split("\n").filter(Boolean);
    if (unfinished.length > 0) throw new Failure(`A change is not committed here (${unfinished.join(", ")}): the image would be of other files than main's. Put it aside (git stash), then run this again`);

    const { builtFrom, inputs } = imageOf(root);
    if (builtFrom === inputs) return `verify.yml names the image of ${inputs}, the files of main, already: nothing to renew`;

    const ask = <T>(args: string[]): T => {
        const { status, output } = gh(args);
        if (status !== 0) throw new Failure(`gh ${args.join(" ")} ended with ${status}: ${output.trim()}`);
        return JSON.parse(output) as T;
    };
    const runs = () => ask<Run[]>(["run", "list", "--workflow", WORKFLOW, "--branch", "main", "--limit", "20", "--json", "databaseId,status,conclusion,url,event"]);
    const ended = async (what: string, which: (all: Run[]) => Run[]): Promise<Run[]> => until(what, () => {
        const all = runs();
        return which(all).every((run) => run.status === "completed") ? all : undefined;
    }, patience).catch(() => {
        throw new Failure(`After ${patience.seconds} seconds ${what} had not ended: run this again, it finds the run`);
    });
    /** The proof of the files of main in a run, and how it ended; nothing when the run proved other files or none. */
    const provedIn = (run: Run) => {
        for (const job of ask<{ jobs: { name: string; conclusion: string | null }[] }>(["api", `repos/${REPOSITORY}/actions/runs/${run.databaseId}/jobs`]).jobs) {
            const proof = proofOf(job.name);
            if (proof?.inputs === inputs) return { digest: proof.digest, conclusion: job.conclusion, run };
        }
        return undefined;
    };

    let found: ReturnType<typeof provedIn>;
    const before = await ended(`the runs of ${WORKFLOW} on main`, (all) => all);
    for (const run of before) if ((found = provedIn(run)) !== undefined) break;
    if (found === undefined) {
        tell(`No run of ${WORKFLOW} published ${inputs}, the files of main: it is started, and this waits for it to publish and prove the image`);
        const { status, output } = gh(["workflow", "run", WORKFLOW, "--ref", "main"]);
        if (status !== 0) throw new Failure(`${WORKFLOW} could not be started: ${output.trim()}`);
        const seen = new Set(before.map((run) => run.databaseId));
        const fresh = (all: Run[]) => all.filter((run) => !seen.has(run.databaseId));
        await until(`a new run of ${WORKFLOW}`, () => fresh(runs()).length > 0, patience);
        const [started] = fresh(await ended(`the run of ${WORKFLOW} that was started`, fresh)) as [Run];
        found = provedIn(started);
        if (found === undefined) throw new Failure(`${started.url} was started for the files of main and proved no image of ${inputs}: read that run, correct it, and run this again. Nothing was written`);
    }
    const { digest, conclusion, run } = found;
    if (conclusion !== "success") throw new Failure(`${run.url} published ${digest} for ${inputs}, and its proof ended in ${conclusion ?? "nothing"}: read that run, correct the image, and publish it again. Nothing was written`);

    const provenance = gh(["attestation", "verify", `oci://${IMAGE}@${digest}`, "--repo", REPOSITORY]);
    if (provenance.status !== 0) throw new Failure(`The provenance of ${IMAGE}@${digest} is not one that ${REPOSITORY} signed: ${provenance.output.trim()}. Nothing was written`);

    // Main may have moved while the run ended: the line is written only for the files that main holds now.
    git(["fetch", "--quiet", "origin", "main"]);
    const moved = git(["diff", "--name-only", head, "origin/main", "--", ...INPUTS]).split("\n").filter(Boolean);
    if (moved.length > 0) throw new Failure(`main changed ${moved.join(", ")} while this ran: the image is no longer the one of main. Run \`git pull --ff-only\`, then this again. Nothing was written`);

    const branch = `chore/job-image-${inputs}`;
    const title = `chore: the jobs run in the image of ${inputs}`;
    const verify = readFileSync(join(root, VERIFY), "utf8");
    git(["switch", "--quiet", "--create", branch]);
    writeFileSync(join(root, VERIFY), verify.replace(new RegExp(`^( *)${lineFor("sha256:[0-9a-f]{64}", "inputs-[0-9a-f]{16}")}$`, "m"), (_, indent: string) => `${indent}${lineFor(digest, inputs)}`));
    git(["add", VERIFY]);
    git(["commit", "--quiet", "--message", `${title}\n\n${run.url} published ${digest} for the files of main, ${inputs}, and proved it. Written by \`mise run job-image:renew\`.`]);
    git(["push", "--quiet", "origin", `HEAD:refs/heads/${branch}`]);
    const body = `The image that ${run.url} published for the files of main, ${inputs}, and proved in the same run: \`${digest}\`. Its provenance was verified (\`gh attestation verify\`). Until this merges, \`mise run release:platform\` refuses a release.\n\nWritten by \`mise run job-image:renew\`.`;
    const pull = gh(["pr", "create", "--base", "main", "--head", branch, "--title", title, "--body", body]);
    if (pull.status !== 0) throw new Failure(`${branch} is pushed, and its pull request could not be opened: ${pull.output.trim()}. Open it (gh pr create), then send it with \`mise run merge\``);
    return `${pull.output.trim()} names ${IMAGE}@${digest}, proved by ${run.url}: send it to the merge queue with \`mise run merge\``;
}
