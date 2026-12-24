// For the tests of the tools that the inherited commands bring (tool.ts): copies of the platform at two releases, and
// a folder where mise finds each tool installed already. No test fetches anything.
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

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

/** The environment of a person with no tool of their own, no download that mise kept, and no network: what works here needs none of them. */
export function alone(data: string, trusted: string): NodeJS.ProcessEnv {
    return { ...process.env, MISE_DATA_DIR: data, MISE_CACHE_DIR: join(data, "cache"), MISE_TRUSTED_CONFIG_PATHS: trusted, MISE_GLOBAL_CONFIG_FILE: join(data, "global.toml"), MISE_OFFLINE: "1", GITHUB_ACTIONS: "" };
}
