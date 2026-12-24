// Composer installs a package from its source so that git checks it (hermetic.ts): the folder of the package is then
// a checkout, with `.git` and with the files that its authors keep out of the archive they publish, such as tests.
// None of that belongs on a website. This copies a folder such as `vendor` for publishing: a checkout becomes what
// `git archive` writes for its commit, which honours the `export-ignore` of the package's own `.gitattributes`, so
// the copy holds what the archive of the package would hold, and the commit still names every byte of it.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { Failure } from "../lib/task.ts";

/** The folders under `folder`, itself included, that git checked out. What is inside one is not searched. */
function checkouts(folder: string): string[] {
    if (existsSync(join(folder, ".git"))) return [folder];
    return readdirSync(folder, { withFileTypes: true }).filter((each) => each.isDirectory()).flatMap((each) => checkouts(join(folder, each.name)));
}

/** Starts a program that reads or writes bytes, and returns what it wrote. */
function bytes(program: string, args: string[], input?: Buffer): Buffer {
    const result = spawnSync(program, args, { input, maxBuffer: 1024 ** 3, stdio: [input ? "pipe" : "ignore", "pipe", "inherit"] });
    if (result.error) throw new Failure(`${program} did not start: ${result.error.message}`);
    if (result.status !== 0) throw new Failure(`${program} ${args.join(" ")} ended with ${result.signal ?? result.status}`);
    return result.stdout;
}

/**
 * Writes `from` in `to`, which it replaces. A file is copied as it is. A checkout of git is written as its commit
 * exports it: without `.git`, without what `.gitattributes` marks `export-ignore`, and without a change that nobody
 * committed. Returns the checkouts, as paths inside `from`.
 */
export function exportPackages(from: string, to: string): string[] {
    if (!existsSync(from)) throw new Failure(`There is no ${from} to export`);
    const packages = checkouts(from);
    rmSync(to, { recursive: true, force: true });
    cpSync(from, to, { recursive: true, verbatimSymlinks: true, filter: (path) => !packages.includes(path) });
    for (const each of packages) {
        const folder = join(to, relative(from, each));
        mkdirSync(folder, { recursive: true });
        bytes("tar", ["-x", "-C", folder], bytes("git", ["-C", each, "archive", "--format=tar", "HEAD"]));
    }
    return packages.map((each) => relative(from, each));
}
