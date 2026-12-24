// The state of a component: what OpenTofu knows it made for one repository. request.ts names it
// <repository id>/<component>.tfstate, in the bucket resources-state. When a component gets another name here, the
// state of each repository must follow it, or the next plan would make everything again. provide.yml does it when a
// person asks the repository to `move-state`, with the credential of the job; state-bucket.ts reaches the bucket.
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
