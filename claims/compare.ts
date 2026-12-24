// Compares what GitHub answered in this run of ask-claims.yml with what it answered the day we recorded it.
// It reads the calls in the workflow itself, their answers in ANSWERS, and asks git which release is the newest and
// which of tell-claims.yml and relay-claims.yml it holds. It needs no token: the repository is public.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Answers, callsIn, THROUGH, TOLD_BY, verdict } from "./claims.ts";
import { RECORDED_ON } from "./recorded.ts";
import { required } from "../lib/inputs.ts";
import { run } from "../lib/run.ts";
import { Failure, task } from "../lib/task.ts";

const root = join(import.meta.dirname, "..");

await task(() => {
    const given = required(["ANSWERS", "REF", "GITHUB_REPOSITORY"]);
    const calls = callsIn(readFileSync(join(root, ".github/workflows/ask-claims.yml"), "utf8"));
    const address = `https://github.com/${given.GITHUB_REPOSITORY}.git`;
    const git = (args: string[]) => run("git", args, { capture: true, cwd: root }).output;

    // Every tag with the commit it names: an annotated tag has a second line, `^{}`, with the commit.
    const tags = new Map<string, string>();
    for (const line of git(["ls-remote", "--tags", address, "v*"]).split("\n")) {
        const [, commit, tag] = /^([0-9a-f]{40})\s+refs\/tags\/(v\d+\.\d+\.\d+)(?:\^\{\})?$/.exec(line.trim()) ?? [];
        if (commit && tag) tags.set(tag, commit);
    }
    if (tags.size === 0) throw new Failure(`git names no release of ${given.GITHUB_REPOSITORY}: nothing can be said of the call by a tag`);
    const numbers = (tag: string) => tag.slice(1).split(".").map(Number);
    const newest = [...tags.keys()].sort((a, b) => numbers(b).map((n, i) => n - numbers(a)[i]!).find((d) => d !== 0) ?? 0)[0]!;
    git(["fetch", "--quiet", "--depth", "1", address, `refs/tags/${newest}`]);
    const held = git(["ls-tree", "--name-only", "FETCH_HEAD", "--", ...[TOLD_BY, THROUGH].map((file) => `.github/workflows/${file}`)]).split("\n");
    const holds = [TOLD_BY, THROUGH].filter((file) => held.includes(`.github/workflows/${file}`));
    const commitOf = (tag: string) => tags.get(tag) ?? `no tag ${tag}`;

    const { wrong, notes } = verdict(calls, JSON.parse(given.ANSWERS) as Answers, given.REF, { tag: newest, holds }, commitOf);
    for (const note of notes) console.log(process.env.GITHUB_ACTIONS ? `::notice::${note}` : note);
    if (wrong.length > 0) {
        throw new Failure([
            `GitHub did not answer as on ${RECORDED_ON} (claims/recorded.ts):`,
            ...wrong,
            "The brokers of cocreiamo/organization decide on these claims. Read what changed before the next publish. Then record the new answers in claims/recorded.ts, with the date and the address of this run.",
        ].join("\n"));
    }
    console.log(`${calls.map((call) => `${call.through ? `through ${call.through} ` : ""}by ${call.by}`).join(", ")}: as recorded on ${RECORDED_ON}.`);
});
