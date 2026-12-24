// A plan that takes something away needs a word for it.
//
// To OpenTofu, a block that is gone from resources.yaml means "destroy it", and a value that cannot be changed in
// place means "destroy it and make it again". Both can take a site or its mail down, and both look, in a difference of
// the file, like any other line. So a plan may destroy only what resources.yaml names under `destroys`:
//
//   destroys: [domain.shop]
//
// A word is the component and the name that the thing has in the file: `domain.shop` for the record `shop` of
// `domain`. It covers everything that the component made under that name, whatever the supplier calls it. A thing
// with no name of its own is covered by the component alone: `vitals`.
//
// The word is read where the plan is shown, on the pull request, and again on main, just before the apply. On a pull
// request a word that the plan does not use is refused too: left in the file, it would let a later change destroy
// that thing unread. So the change after a destroy takes the word away.
import type { Planned } from "./look.ts";

/** The word that lets a plan of this component destroy the resource at this address. */
export function wordFor(component: string, address: string): string {
    // The name is the last key of the address, as in cloudflare_dns_record.this["shop"]. A number is a position, not a name.
    const key = /\["((?:[^"\\]|\\.)*)"\]$/.exec(address)?.[1];
    return key === undefined ? component : `${component}.${key.replaceAll(/\\(.)/g, "$1")}`;
}

/** What the plan of a component would destroy, each with the word that would allow it. A replacement destroys first. */
export function destroyedBy(component: string, planned: readonly Planned[]): { what: string; done: string[]; word: string }[] {
    return planned.filter(({ resource, done }) => resource && done.includes("delete")).map(({ what, done }) => ({ what, done, word: wordFor(component, what) }));
}

/**
 * What is wrong between the plans and the words, one line each, for a person to act on; empty when nothing is.
 * `plans` holds what the plan of each component would change. With `everyWordIsUsed`, a word that no plan uses is
 * wrong too: that is asked on a pull request, where the plans are those of the whole change.
 */
export function refusals(plans: Readonly<Record<string, readonly Planned[]>>, words: readonly string[], everyWordIsUsed: boolean): string[] {
    const destroyed = Object.entries(plans).flatMap(([component, planned]) => destroyedBy(component, planned).map((each) => ({ component, ...each })));
    const unsaid = destroyed.filter(({ word }) => !words.includes(word));
    const missing = [...new Set(unsaid.map(({ word }) => word))].sort();
    const unused = everyWordIsUsed ? words.filter((word) => !destroyed.some((each) => each.word === word)).sort() : [];
    return [
        ...unsaid.map(({ component, what, done }) => `The plan of ${component} would destroy ${what}${done.length > 1 ? ", and make it again" : ""}, and resources.yaml does not say so.`),
        ...(missing.length > 0 ? [`If that is meant, write in resources.yaml \`destroys: [${missing.join(", ")}]\`, beside the words that are there. If it is not, the declaration differs from what is online: correct it.`] : []),
        ...unused.map((word) => `resources.yaml says \`destroys: ${word}\`, and the plan destroys nothing of that name: take the word away. Left there, it would let a later change destroy it unread.`),
    ];
}
