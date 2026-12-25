// Which parts of the life of a repository run for an event: verify, release, provide, publish, back up, restore.
// lifecycle.yml asks once, in a job with no credential, and starts only the workflows this names. What is different
// in a repository is in its resources.yaml, and nowhere else.
import { declarationOf, type Declaration } from "../provide/request.ts";
import { renaming } from "../provide/state.ts";
import { Failure } from "../lib/task.ts";

export interface Event {
    /** pull_request, push, schedule or workflow_dispatch. */
    name: string;
    ref: string;
    /** Who made the event happen, as GitHub names it: for a push, who pushed or merged. */
    actor: string;
    /** For a pull request, the branch that it comes from; empty for any other event. */
    headRef: string;
    /** What a person asked for by hand: publish, provide, move-state, back-up or restore. */
    do: string;
    /** The day of the backup to restore, or nothing for the latest. */
    day: string;
    /** For move-state: the name that a component had here, and the one it has now. */
    old: string;
    new: string;
    /** The files that the push, or the pull request, changed. */
    changed: string[];
}

/**
 * What lifecycle.yml reads, each a text: empty means "not this time". `verify` says how much: `all` of `mise run ci`;
 * `build`, which is `update` and `build` alone; or `nothing`, where the event is one that verifies and the merge queue
 * has verified this very tree already. With `nothing` the job is skipped and its check is still reported.
 */
export type Jobs = Record<
    "verify" | "built-files" | "also-allow-licenses" | "release" | "provide" | "publish-site" | "publish-site-address" | "publish-wordpress-theme" | "publish-tag-manager" | "back-up" | "restore" | "move-state-old" | "move-state-new" | "hosting-address" | "hosting-host-key",
    string
>;

const MAIN = "refs/heads/main";
/**
 * The merge queue, as GitHub names who merged: the App of Trunk. GitHub sets this name from the credential that made
 * the merge, so no commit can claim it. Seen on 2026-12-24: `trunk-io[bot]` for a merge of the queue, the login of the
 * person for a merge by hand.
 */
const QUEUE = "trunk-io[bot]";
/** Where the merge queue builds what it tests: the pull request from such a branch is the queue's, not a person's. */
const BRANCHES_OF_THE_QUEUE = "trunk-merge/";
const ASKED = ["publish", "provide", "move-state", "back-up", "restore"];
/** A change to one of these may change what is provided: the declaration, and the pin of the platform. */
const DECLARES = ["resources.yaml", ".github/workflows/lifecycle.yml"];

export function jobsFor(event: Event, resources: string): Jobs {
    const declared: Partial<Declaration> = resources.trim() ? declarationOf(resources) : {};
    const main = event.ref === MAIN;
    const by = { hand: event.name === "workflow_dispatch", night: event.name === "schedule", push: event.name === "push", pullRequest: event.name === "pull_request" };
    if (by.hand && !ASKED.includes(event.do)) throw new Failure("By hand, ask for publish, provide, move-state, back-up or restore");
    const asked = (what: string) => by.hand && event.do === what;
    const tag = by.push && event.ref.startsWith("refs/tags/v");

    const backUp = declared["back-up"]?.wordpress !== undefined;
    if ((asked("back-up") || asked("restore")) && !backUp) throw new Failure("resources.yaml declares no backup");
    if ((asked("back-up") || asked("restore") || asked("provide") || asked("move-state")) && !main) throw new Failure("Only main provides, moves a state, backs up and restores");
    if (asked("move-state") && !(event.old && event.new)) throw new Failure("move-state needs old and new: the name that the component had, and the one it has now");
    // Refused here, before any job holds a credential.
    const moved = asked("move-state") ? renaming(event.old, event.new) : { from: "", to: "" };
    if (asked("restore") && event.day && !/^\d{4}-\d{2}-\d{2}$/.test(event.day)) throw new Failure("The day of a backup is written like 2026-12-31");

    const publish = main && ((by.push && !tag) || asked("publish"));
    const built = Object.fromEntries(Object.entries(declared.publish ?? {}).map(([adapter, { "built-files": folder }]) => [adapter, folder]));
    if (asked("publish") && main && Object.keys(built).length === 0 && declared["tag-manager"] === undefined) throw new Failure("resources.yaml declares nothing to publish");
    // A change is verified once, by the merge queue, on main plus the change: the tree that the queue then merges.
    // So main does not verify it again. It builds, and only what a later job publishes. What reached main any other
    // way was verified by nobody, and is verified here, whole.
    const verifiedByTheQueue = main && ((by.push && event.actor === QUEUE) || asked("publish"));
    const verifies = by.pullRequest || (by.push && !tag) || asked("publish");
    // The pull request of an author is not verified: the queue will. It is the one that a person reads, so it is the
    // one that shows the plan; the pull request of the queue, which nobody opens, plans nothing. This is asked there
    // only when lifecycle.yml starts the job: with the label `plan`, or for a release of the platform.
    const ofAnAuthor = by.pullRequest && !event.headRef.startsWith(BRANCHES_OF_THE_QUEUE);
    const verify = !verifies ? "" : ofAnAuthor ? "nothing" : !verifiedByTheQueue ? "all" : Object.keys(built).length > 0 ? "build" : "nothing";
    const redeclared = event.changed.some((file) => DECLARES.includes(file));
    const tagManager = declared["tag-manager"] !== undefined && publish && (by.hand || redeclared);
    const reachesHosting = (publish && declared.publish?.["wordpress-theme"] !== undefined) || ((by.night || asked("back-up") || asked("restore")) && backUp);
    const yes = (condition: boolean) => (condition ? "true" : "");

    return {
        verify,
        "built-files": JSON.stringify(verify === "all" || verify === "build" ? built : {}),
        "also-allow-licenses": verify === "all" ? (declared.verify?.["also-allow-licenses"] ?? []).join(", ") : "",
        release: yes(tag),
        // A plan is made and applied only for a change of the declaration: main applies the plan that the pull request
        // of the author showed, and refuses one that is no longer the same.
        provide: yes(declared.domain !== undefined && (((ofAnAuthor || (by.push && main)) && redeclared) || by.night || asked("provide"))),
        "publish-site": publish ? (declared.publish?.site?.worker ?? "") : "",
        // The site of a repository answers at its domain: the publish asks that address which commit it serves.
        "publish-site-address": publish && declared.publish?.site !== undefined ? `https://${declared.domain!.name}` : "",
        "publish-wordpress-theme": yes(publish && declared.publish?.["wordpress-theme"] !== undefined),
        "publish-tag-manager": tagManager ? declared.domain!.name : "",
        "back-up": yes(backUp && (by.night || asked("back-up"))),
        restore: asked("restore") ? event.day || "latest" : "",
        "move-state-old": moved.from,
        "move-state-new": moved.to,
        "hosting-address": reachesHosting ? declared.hosting!.address : "",
        "hosting-host-key": reachesHosting ? declared.hosting!["host-key"] : "",
    };
}
