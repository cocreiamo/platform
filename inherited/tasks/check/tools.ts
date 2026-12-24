#!/usr/bin/env node
//MISE description="Every tool is locked in mise.lock, with the checksum of its download for Linux and for macOS, and Node is one of them"
// mise installs from mise.lock what it records, and jdx/mise-action does so in every job: a tool whose download
// changes no longer installs. `mise lock` writes it, and `mise lock --check` reads it without the network.
// https://mise.jdx.dev/dev-tools/mise-lock.html#checking-the-lockfile
// A folder of its own with a mise.lock, such as provide/ in platform, is checked as well.
// The tools of the inherited commands, such as actionlint, are not tools of the repository: they are locked in the
// mise.lock of the platform, and lib/tool.ts installs them from there. Node is the one tool that the repository must
// name itself: the commands are Node scripts, so mise needs it before any of them starts.
import { realpathSync } from "node:fs";
import { dirname, sep } from "node:path";
import { copied } from "../../../lib/copied.ts";
import { run } from "../../../lib/run.ts";
import { Failure, task } from "../../../lib/task.ts";

/** Where the tools run: the runners of GitHub, and the computers of the people who work on the project. */
const platforms = "linux-x64,macos-arm64";

await task(() => {
    const nodes = JSON.parse(run("mise", ["ls", "--current", "--json", "node"], { capture: true }).output) as { source?: { path?: string } }[];
    // Not the Node of the computer or of the runner, which is another one on each.
    if (!nodes.some(({ source }) => source?.path?.startsWith(`${realpathSync(".")}${sep}`))) {
        throw new Failure('mise.toml names no Node, and the inherited commands run on it: add `node = "<version>"` to its `[tools]`, the version that README.md of cocreiamo/platform names, and run `mise lock`');
    }
    const theirs = copied().map((each) => new RegExp(each));
    const folders = run("git", ["ls-files", "-z", "--", "**/mise.lock"], { capture: true })
        .output.split("\0")
        .filter((path) => path !== "" && !theirs.some((each) => each.test(path)))
        .map((path) => dirname(path));
    for (const folder of new Set([".", ...folders])) {
        if (run("mise", ["--cd", folder, "lock", "--check", "--platform", platforms], { accept: [0, 1] }).status !== 0) {
            throw new Failure(`mise.lock in ${folder} is not that of its mise.toml: run \`mise --cd ${folder} lock --platform ${platforms}\`, and commit mise.lock and .mise/locks`);
        }
    }
    // With lockfile = true, mise writes mise.lock again as soon as it installs a tool of a newer mise.toml, so the lock
    // checked above may be one that nobody committed. In a job jdx/mise-action has installed with --locked already.
    const locks = [":(glob)**/mise.lock", ":(glob)**/.mise/locks/**"];
    const changed = [
        ...run("git", ["diff", "--name-only", "-z", "--", ...locks], { capture: true }).output.split("\0"),
        ...run("git", ["ls-files", "--others", "--exclude-standard", "-z", "--", ...locks], { capture: true }).output.split("\0"),
    ].filter(Boolean);
    if (changed.length > 0) throw new Failure(`mise wrote ${changed.join(", ")}: commit it`);
});
