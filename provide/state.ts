// The state of a component: what OpenTofu knows it made for one repository. request.ts names it
// <repository id>/<component>.tfstate, in the bucket resources-state. When a component gets another name here, the
// state of each repository must follow it, or the next plan would make everything again. provide.yml does it when a
// person asks the repository to `move-state`, with the credential of the job; state-bucket.ts reaches the bucket.
//
// The state also says whose a record is: provide.ts reads what it holds before each plan, with `heldIn`.
import { Failure } from "../lib/task.ts";

export const BUCKET = "resources-state";

/** The bucket, as much as moving a state needs of it. Reading what is not there gives nothing; any other trouble throws. */
export interface Storage {
    read(key: string): Uint8Array | undefined;
    write(key: string, bytes: Uint8Array): void;
    remove(key: string): void;
}

/** The two names of a component whose state moves: each a name that a folder of provide/components can have, and not the same. */
export function renaming(from: string, to: string): { from: string; to: string } {
    for (const name of [from, to]) if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Failure(`"${name}" is not the name of a component`);
    if (from === to) throw new Failure(`${from} has that name already`);
    return { from, to };
}

export function stateKey(repositoryId: string, component: string): string {
    if (!/^\d+$/.test(repositoryId)) throw new Failure(`"${repositoryId}" is not the number of a repository`);
    return `${repositoryId}/${component}.tfstate`;
}

const same = (a: Uint8Array | undefined, b: Uint8Array): boolean => a !== undefined && Buffer.compare(a, b) === 0;

/**
 * Moves the state of one component of one repository to another name, and says what it did. The old state is deleted
 * last, and only when both states, read again from the bucket, are byte for byte what was read at the start: stopped
 * anywhere before, the old state is still whole.
 */
export function moveState(storage: Storage, repositoryId: string, from: string, to: string): string {
    renaming(from, to);
    const [old, renamed] = [stateKey(repositoryId, from), stateKey(repositoryId, to)];
    const state = storage.read(old);
    if (state === undefined || state.length === 0) throw new Failure(`${BUCKET} has no ${old}: nothing was changed`);
    // Moving over a state would forget everything that it knows was made.
    if (storage.read(renamed) !== undefined) throw new Failure(`${BUCKET} has a ${renamed} already: nothing was changed`);
    // OpenTofu keeps this file beside a state for as long as an apply runs.
    if (storage.read(`${old}.tflock`) !== undefined) throw new Failure(`${old} is locked: an apply is running, or one stopped and left ${old}.tflock. Nothing was changed`);
    storage.write(renamed, state);
    if (!same(storage.read(renamed), state)) throw new Failure(`${renamed} is not the copy of ${old} that was sent: ${old} is still there. Delete ${renamed} and start again`);
    if (!same(storage.read(old), state)) throw new Failure(`${old} changed while it was copied: it is still there. Delete ${renamed} and start again`);
    storage.remove(old);
    return `Moved ${old} to ${renamed} in ${BUCKET}: ${state.length} bytes, read back and compared before the old one was deleted`;
}

interface Shown {
    format_version?: unknown;
    values?: { root_module?: Module };
}
interface Module {
    resources?: { mode?: unknown; values?: { id?: unknown } }[];
    child_modules?: Module[];
}

/**
 * The ids of what a state holds, from what `atmos terraform show -json` writes for it. A component is told them before
 * it plans: what the state of a repository holds is of that repository, whatever is written on it online. A state that
 * is not there yet holds nothing; an answer that is not the one of `tofu show -json` throws, and is never read as
 * "nothing".
 */
export function heldIn(shown: string): string[] {
    let answer: Shown;
    try {
        // In a job of GitHub, Atmos puts `::group::` and `::endgroup::` around what tofu writes: those lines are for GitHub.
        answer = JSON.parse(shown.split("\n").filter((line) => !line.startsWith("::")).join("\n")) as Shown;
    } catch {
        throw new Failure("`tofu show -json` did not answer with JSON: what the state holds is not known");
    }
    // 1.x: OpenTofu promises that a newer 1.x only adds to what is read here.
    if (answer === null || typeof answer.format_version !== "string" || !answer.format_version.startsWith("1.")) throw new Failure("`tofu show -json` did not answer as its format 1 says: what the state holds is not known");
    // The same command shows a plan when it is given one, and a plan has no `values`: it must not look like an empty state.
    if ("planned_values" in answer || "resource_changes" in answer) throw new Failure("`tofu show -json` answered with a plan, not with the state: what the state holds is not known");
    const made = (module: Module): unknown[] => [
        // What a `data` block read is not something that the state holds.
        ...(module.resources ?? []).filter((each) => each.mode === "managed").map((each) => each.values?.id),
        ...(module.child_modules ?? []).flatMap(made),
    ];
    const ids = made(answer.values?.root_module ?? {});
    if (!ids.every((id) => typeof id === "string" && id !== "")) throw new Failure("The state holds something without an id: what it holds is not known");
    return (ids as string[]).sort();
}
