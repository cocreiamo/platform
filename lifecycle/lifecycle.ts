// Which parts of the life of a repository run for an event: verify, release, provide, publish, back up, restore.
// lifecycle.yml asks once, in a job with no credential, and starts only the workflows this names. What is different
// in a repository is in its resources.yaml, and nowhere else.
import { declarationOf, type Declaration } from "../provide/request.ts";
import { Failure } from "../lib/task.ts";

export interface Event {
    /** pull_request, push, schedule or workflow_dispatch. */
    name: string;
    ref: string;
    /** What a person asked for by hand: publish, provide, back-up or restore. */
    do: string;
    /** The day of the backup to restore, or nothing for the latest. */
    day: string;
    /** The files that the push, or the pull request, changed. */
    changed: string[];
}

/** What lifecycle.yml reads, each a text: empty means "not this time". */
export type Jobs = Record<
    "verify" | "built-files" | "also-allow-licenses" | "release" | "provide" | "publish-site" | "publish-wordpress-theme" | "publish-tag-manager" | "back-up" | "restore" | "hosting-address" | "hosting-host-key",
    string
>;

const MAIN = "refs/heads/main";
const ASKED = ["publish", "provide", "back-up", "restore"];
/** A change to one of these may change what is provided: the declaration, and the pin of the platform. */
const DECLARES = ["resources.yaml", ".github/workflows/lifecycle.yml"];

export function jobsFor(event: Event, resources: string): Jobs {
    const declared: Partial<Declaration> = resources.trim() ? declarationOf(resources) : {};
    const main = event.ref === MAIN;
    const by = { hand: event.name === "workflow_dispatch", night: event.name === "schedule", push: event.name === "push", pullRequest: event.name === "pull_request" };
    if (by.hand && !ASKED.includes(event.do)) throw new Failure("By hand, ask for publish, provide, back-up or restore");
    const asked = (what: string) => by.hand && event.do === what;
    const tag = by.push && event.ref.startsWith("refs/tags/v");

    const backUp = declared["back-up"]?.wordpress !== undefined;
    if ((asked("back-up") || asked("restore")) && !backUp) throw new Failure("resources.yaml declares no backup");
    if ((asked("back-up") || asked("restore") || asked("provide")) && !main) throw new Failure("Only main provides, backs up and restores");
    if (asked("restore") && event.day && !/^\d{4}-\d{2}-\d{2}$/.test(event.day)) throw new Failure("The day of a backup is written like 2026-12-31");

    const verify = by.pullRequest || (by.push && !tag) || asked("publish");
    const publish = main && ((by.push && !tag) || asked("publish"));
    const built = Object.fromEntries(Object.entries(declared.publish ?? {}).map(([adapter, { "built-files": folder }]) => [adapter, folder]));
    const redeclared = event.changed.some((file) => DECLARES.includes(file));
    const tagManager = declared["tag-manager"] !== undefined && publish && (by.hand || redeclared);
    const reachesHosting = (publish && declared.publish?.["wordpress-theme"] !== undefined) || ((by.night || asked("back-up") || asked("restore")) && backUp);
    const yes = (condition: boolean) => (condition ? "true" : "");

    return {
        verify: yes(verify),
        "built-files": JSON.stringify(verify ? built : {}),
        "also-allow-licenses": verify ? (declared.verify?.["also-allow-licenses"] ?? []).join(", ") : "",
        release: yes(tag),
        // A plan is made and applied only for a change of the declaration: main applies the plan that the pull request showed.
        provide: yes(declared.domain !== undefined && (((by.pullRequest || (by.push && main)) && redeclared) || by.night || asked("provide"))),
        "publish-site": publish ? (declared.publish?.site?.worker ?? "") : "",
        "publish-wordpress-theme": yes(publish && declared.publish?.["wordpress-theme"] !== undefined),
        "publish-tag-manager": tagManager ? declared.domain!.name : "",
        "back-up": yes(backUp && (by.night || asked("back-up"))),
        restore: asked("restore") ? event.day || "latest" : "",
        "hosting-address": reachesHosting ? declared.hosting!.address : "",
        "hosting-host-key": reachesHosting ? declared.hosting!["host-key"] : "",
    };
}
