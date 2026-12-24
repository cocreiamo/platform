// For the tests of the tools that the inherited commands bring (tool.ts): copies of the platform at two releases, and
// a folder where mise finds each tool installed already. No test fetches anything.
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { runInTest } from "./run-in-test.ts";

const platform = join(import.meta.dirname, "..");
const miseToml = readFileSync(join(platform, "mise.toml"), "utf8");
const miseLock = readFileSync(join(platform, "mise.lock"), "utf8");

/** What mise.lock of the platform records for a tool: its lines, and its version. */
export function locked(tool: string): { lines: string; version: string } {
    const lines = new RegExp(`^\\[\\[tools\\.${tool}\\]\\]\\n[^]*?(?=^\\[\\[|(?![^]))`, "m").exec(miseLock)?.[0];
    if (lines === undefined) throw new Error(`mise.lock of the platform has no ${tool}`);
    return { lines, version: /^version = "(.*)"$/m.exec(lines)![1]! };
}

/** The Node of the platform as a tool of a repository: the line of mise.toml, and the lines of mise.lock. */
export const node = { asked: /^node = ".*"$/m.exec(miseToml)![0], ...locked("node") };

/** A copy of what a project gets of the platform. With `actionlint`, a release that asks for that version of it. */
export function platformCopy(actionlint?: string): string {
    const copy = realpathSync(mkdtempSync(join(tmpdir(), "platform-")));
    for (const each of ["lib", "inherited", ".mise", "mise.toml", "mise.lock"]) cpSync(join(platform, each), join(copy, each), { recursive: true });
    if (actionlint !== undefined) {
        const now = locked("actionlint");
        writeFileSync(join(copy, "mise.toml"), miseToml.replace(`actionlint = "${now.version}"`, `actionlint = "${actionlint}"`));
        writeFileSync(join(copy, "mise.lock"), miseLock.replace(now.lines, now.lines.replaceAll(now.version, actionlint)));
    }
    return copy;
}

/**
 * A repository that offers commands to others, as mise fetches it: its own mise.toml and mise.lock, which ask for
 * this version of actionlint and for nothing else.
 */
export function offeringCopy(actionlint: string): string {
    const copy = realpathSync(mkdtempSync(join(tmpdir(), "offering-")));
    const now = locked("actionlint");
    writeFileSync(join(copy, "mise.toml"), `[tools]\nactionlint = "${actionlint}"\n`);
    writeFileSync(join(copy, "mise.lock"), `lockfile_version = 5\n\n${now.lines.replaceAll(now.version, actionlint)}`);
    return copy;
}

/**
 * A folder for MISE_DATA_DIR where these tools are installed, each a program that says its name, its version and the
 * folder it runs in. The Node that runs the test is there too, since the commands run on it.
 */
export function installed(tools: Record<string, string[]>): string {
    const data = realpathSync(mkdtempSync(join(tmpdir(), "mise-data-")));
    for (const [tool, versions] of Object.entries(tools)) {
        for (const version of versions) {
            const program = join(data, "installs", tool, version, tool);
            mkdirSync(dirname(program), { recursive: true });
            writeFileSync(program, `#!/bin/sh\necho "${tool} ${version} in $PWD"\n`);
            chmodSync(program, 0o755);
        }
    }
    mkdirSync(join(data, "installs/node"), { recursive: true });
    symlinkSync(dirname(dirname(process.execPath)), join(data, "installs/node", node.version));
    return data;
}

/**
 * Puts in `data` a program that a tool of this platform brings in its `bin`, as one from PyPI does. mise names the
 * folder of such a tool after its version and its lock, so mise is asked where it is.
 */
export function installedBin(data: string, platform: string, tool: string, program: string): void {
    const listed = runInTest("mise", ["--cd", platform, "ls", "--json", tool], { env: alone(data, platform) });
    const [{ version, install_path: folder }] = JSON.parse(listed.stdout) as [{ version: string; install_path: string }];
    mkdirSync(join(folder, "bin"), { recursive: true });
    writeFileSync(join(folder, "bin", program), `#!/bin/sh\necho "${program} ${version} $* in $PWD"\n`);
    chmodSync(join(folder, "bin", program), 0o755);
}

/** The environment of a person with no tool of their own, no download that mise kept, and no network: what works here needs none of them. */
export function alone(data: string, trusted: string): NodeJS.ProcessEnv {
    return { ...process.env, MISE_DATA_DIR: data, MISE_CACHE_DIR: join(data, "cache"), MISE_TRUSTED_CONFIG_PATHS: trusted, MISE_GLOBAL_CONFIG_FILE: join(data, "global.toml"), MISE_OFFLINE: "1" };
}

/**
 * For a test that gives its program another HOME: where mise keeps the tools of this computer, so that a tool of the
 * platform is found there, as in a job, and not installed again in the new home.
 */
export function storeOfThisComputer(): NodeJS.ProcessEnv {
    return { MISE_DATA_DIR: process.env.MISE_DATA_DIR ?? join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"), "mise") };
}

/**
 * For a test that pretends one program of a tool of the platform, such as the ssh that would reach a real server: the
 * tools of this computer, each by a link, and in place of `tool` a `program` that is the shell lines of `body`. A
 * command finds a program of the platform by asking mise (tool.ts), never on the PATH, so that is where it is pretended.
 */
export function storeWithPretended(tool: string, program: string, body: string): NodeJS.ProcessEnv {
    const real = storeOfThisComputer().MISE_DATA_DIR!;
    const data = realpathSync(mkdtempSync(join(tmpdir(), "mise-data-")));
    mkdirSync(join(data, "installs"));
    for (const each of readdirSync(join(real, "installs"))) symlinkSync(join(real, "installs", each), join(data, "installs", each));
    const listed = runInTest("mise", ["--cd", platform, "ls", "--json", tool], { env: { ...process.env, MISE_DATA_DIR: data, MISE_TRUSTED_CONFIG_PATHS: platform } });
    const [{ install_path: folder }] = JSON.parse(listed.stdout) as [{ install_path: string }];
    // The folder of the tool is its own here, and not the link to the real one.
    rmSync(join(data, "installs", relative(join(data, "installs"), folder).split(sep)[0]!), { recursive: true, force: true });
    // Where mise looks for the programs of a tool: `.mise-bins` for one of conda-forge, `bin` for the others.
    for (const bin of [".mise-bins", "bin"]) {
        mkdirSync(join(folder, bin), { recursive: true });
        writeFileSync(join(folder, bin, program), `#!/bin/sh\n${body}\n`);
        chmodSync(join(folder, bin, program), 0o755);
    }
    return { MISE_DATA_DIR: data };
}
