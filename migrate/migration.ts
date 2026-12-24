// Moves a repository to a breaking release of the platform: the same steps for every repository, from any release
// that is still supported, and a second run changes nothing. It says what it took away, what it kept and why, and
// what is left for a person. It does not commit.
//
// It began as a Python script that moved the first repositories to v6. It does what the script did, but where the
// script was wrong: the tests say where, each with "the script".
//
// Each step names the release that brought it. A step may be deleted 30 days after that release was published: no
// supported repository is older than that. Steps 2, 6, 7, 9 and 10 are for every release and stay.
//
// It imports nothing that `npm ci` brings: a repository runs it from a fresh checkout of the release.
import { chmodSync, copyFileSync, existsSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lockPlatforms, lockPlatformsSetting } from "../lib/lock-platforms.ts";
import { run } from "../lib/run.ts";
import { Failure } from "../lib/task.ts";

/** The tools that only the check of the licences used, each with the words that show somebody else uses it. */
const TOOLS_OF_REUSE = [["pipx:reuse", "reuse"], ["uv", "uvx?"], ["python", "python3?|pip3?"]] as const;

/** Files that say a repository holds Python of its own, whatever their folder. */
const PYTHON_PROJECT_FILES = ["pyproject.toml", "uv.lock", "requirements.txt"];

/**
 * Moves the repository in `repository` to the release that the checkout in `platform` is at.
 * `say` gets each line for the person: what was taken away, what was kept, what is left to do.
 */
export function migrate(repository: string, platform: string, say: (line: string) => void = console.log): void {
    const here = (path: string) => join(repository, path);
    /** A text file with the line ends of Unix, whatever it had: what is written back has only those. */
    const read = (path: string) => readFileSync(here(path), "utf8").replace(/\r\n?/g, "\n");
    const remove = (path: string) => rmSync(here(path), { recursive: true, force: true });
    const git = (args: string[], accept = [0]) => run("git", args, { cwd: repository, capture: true, accept }).output;

    const commit = run("git", ["-C", platform, "rev-parse", "HEAD"], { capture: true }).output.trim();
    const described = run("git", ["-C", platform, "describe", "--tags", "--exact-match"], { capture: true, accept: [0, 128] });
    if (described.status !== 0) throw new Failure(`The platform in ${platform} is not at a release: check out the tag of the release`);
    const version = described.output.trim();
    if (!existsSync(here("mise.toml"))) throw new Failure("No mise.toml here: run this in the folder of the repository");

    // 0. mise reads the mise.toml of a repository only when a person trusted it: a fresh clone is not.
    run("mise", ["trust", "-q"], { cwd: repository });

    let miseToml = read("mise.toml");
    // 1. (v5) One include of the platform, not two.
    miseToml = miseToml.replace(/include = \[\n\s*"git::https:\/\/github\.com\/cocreiamo\/platform\.git\/\/inherited\/mise\.toml\?ref=[0-9a-f]{40}",[^\n]*\n\]\n/g, "");
    // 2. The pin of the commands.
    const commandsPin = /(platform\.git\/\/inherited\/tasks\?ref=)[0-9a-f]{40}(",) # v\S+/g;
    if ([...miseToml.matchAll(commandsPin)].length !== 1) throw new Failure("mise.toml must include inherited/tasks of the platform once, by a commit with its version beside it");
    miseToml = miseToml.replace(commandsPin, (_, before: string, after: string) => `${before}${commit}${after} # ${version}`);
    // 3. (v6) The check of the licences is inherited: take away the command that runs `reuse lint`, under any name,
    //    with the comment above it and one of the two empty lines around it.
    for (const [block] of [...miseToml.matchAll(/^(?:#[^\n]*\n)*\[tasks\.[^\]\n]+\]\n(?:(?!\[)[^\n]+\n)*\n?/gm)]) {
        if (!/\breuse(?:@\S+)? lint\b/.test(block)) continue;
        miseToml = miseToml.replace(block, () => "");
        say(`mise.toml: took away ${block.split("]")[0]!.split("[").at(-1)}`);
    }
    // 4. (v5) Node is a tool of the repository.
    if (!/^node\s*=/m.test(miseToml)) {
        const node = '# The inherited commands run on it.\nnode = "24.24.0"\n';
        miseToml = miseToml.includes("[tools]\n") ? miseToml.replace("[tools]\n", () => `[tools]\n${node}`) : `${miseToml.replace(/\n+$/, "")}\n\n[tools]\n${node}`;
    }
    // 5. (v6) The tools that only that check used go away, each unless something else here uses it: its word in what
    //    is left of mise.toml, in mise-tasks/ or in .github/, or a Python file that git tracks. In doubt the tool stays.
    //    The locks of mise are not files of the repository's Python: reuse has a uv.lock there. All three are decided
    //    before anything is deleted.
    const pythonFiles = git(["ls-files"]).trim().split("\n")
        .filter((file) => !file.startsWith(".mise/locks/") && (file.endsWith(".py") || PYTHON_PROJECT_FILES.includes(file.split("/").at(-1)!)));
    const decided = TOOLS_OF_REUSE.flatMap(([tool, words]) => {
        // The line of the tool, with the comment above it.
        const line = new RegExp(`^(?:#[^\\n]*\\n)*"?${tool}"?\\s*=[^\\n]*\\n`, "gm");
        const without = miseToml.replace(line, "");
        if (without === miseToml) return [];
        const rest = without.split("\n").filter((each) => !each.trimStart().startsWith("#")).join("\n");
        const users = [
            ...(new RegExp(`(?<![\\w:-])(?:${words})(?![\\w-])`).test(rest) ? ["mise.toml"] : []),
            // 1: no file has the word.
            ...git(["grep", "-lwE", words, "--", "mise-tasks", ".github"], [0, 1]).split(/\s+/).filter(Boolean),
            ...(tool === "pipx:reuse" ? [] : pythonFiles),
        ];
        return [{ tool, line, users }];
    });
    /** Folders to delete at the end, once the files are written. */
    const gone = [".mise/locks/npm-lhci-cli"];
    for (const { tool, line, users } of decided) {
        if (users.length > 0) {
            say(`mise.toml: kept ${tool}, used by ${users.slice(0, 5).join(", ")}`);
            continue;
        }
        miseToml = miseToml.replace(line, "");
        say(`mise.toml: took away ${tool}`);
        if (tool === "pipx:reuse") gone.push(".mise/locks/pipx-reuse");
        // What told uv which Python to take goes with uv, and [env] with it when nothing else is there.
        const setting = /^(?:#[^\n]*\n)*UV_PYTHON_PREFERENCE\s*=[^\n]*\n/gm;
        if (tool === "uv" && setting.test(miseToml)) {
            miseToml = miseToml.replace(setting, "").replace(/^\[env\]\n(?:\n|(?=\[)|(?![^]))/m, "");
            say("mise.toml: took away UV_PYTHON_PREFERENCE of [env]");
        }
    }
    // 10. The tools are locked for the platforms that the platform declares (v8: Linux, and no longer macOS). A plain
    //     `mise lock` reads them in mise.toml, so the line is written there.
    const platformsLine = /^lockfile_platforms\s*=[^\n]*$/m;
    const before = platformsLine.exec(miseToml)?.[0];
    if (before === undefined && !miseToml.includes("[settings]\n")) {
        miseToml = miseToml.replace(/^(?=\[)/m, () => `[settings]\n${lockPlatformsSetting}\n\n`);
    } else if (before === undefined) {
        miseToml = miseToml.replace("[settings]\n", () => `[settings]\n${lockPlatformsSetting}\n`);
    } else {
        miseToml = miseToml.replace(platformsLine, () => lockPlatformsSetting);
    }
    if (before !== lockPlatformsSetting) say(`mise.toml: the tools are locked for ${lockPlatforms.join(", ")}${before === undefined ? "" : `, no longer for ${before.split("=")[1]!.trim()}`}`);
    miseToml = `${miseToml.replace(/\n+$/, "")}\n`;

    // 6. The pin of the workflow. Nothing is written before both pins are found.
    const workflow = ".github/workflows/lifecycle.yml";
    if (!existsSync(here(workflow))) throw new Failure(`No ${workflow} here: cocreiamo/template has it`);
    const workflowPin = /(cocreiamo\/platform\/\.github\/workflows\/lifecycle\.yml@)[0-9a-f]{40} # v\S+/g;
    const lifecycle = read(workflow);
    if ([...lifecycle.matchAll(workflowPin)].length !== 1) throw new Failure(`${workflow} must call lifecycle.yml of the platform once, by a commit with its version beside it`);
    writeFileSync(here("mise.toml"), miseToml);
    writeFileSync(here(workflow), lifecycle.replace(workflowPin, (_, before: string) => `${before}${commit} # ${version}`));

    // 7. The files that are the same everywhere.
    for (const same of ["SECURITY.md", ".github/workflows/scorecard.yml"]) {
        copyFileSync(join(platform, same), here(same));
        chmodSync(here(same), statSync(join(platform, same)).mode & 0o7777);
    }

    // 8. (v6) A workflow that only this repository has is declared with its reason. The reason is a person's: the line
    //    is written without one, and check:shape fails on it until somebody writes it or moves the workflow to a command.
    const declared = existsSync(here(".github/own-workflows")) ? read(".github/own-workflows") : "";
    const own = readdirSync(here(".github/workflows")).sort()
        .filter((name) => !["lifecycle.yml", "scorecard.yml"].includes(name) && !declared.split("\n").some((each) => each.startsWith(`${name}:`)));
    if (own.length > 0) {
        writeFileSync(here(".github/own-workflows"), declared + own.map((name) => `${name}:\n`).join(""));
        say(`.github/own-workflows: WRITE THE REASON after the colon, or move the workflow to a command: ${own.join(", ")}`);
    }

    // 9. The lock holds the tools of the repository only (v5: the lock of Lighthouse CI is the platform's).
    remove("mise.lock");
    for (const folder of gone) remove(folder);
    for (const folder of [".mise/locks", ".mise"]) {
        if (statSync(here(folder), { throwIfNoEntry: false })?.isDirectory() && readdirSync(here(folder)).length === 0) rmdirSync(here(folder));
    }
    run("mise", ["trust", "-q"], { cwd: repository });
    run("mise", ["lock", "--platform", lockPlatforms.join(",")], { cwd: repository });
    say("Now: read `git diff`, `git add` the files by name (new: SECURITY.md, scorecard.yml, own-workflows; gone: .mise/locks), commit, and run `mise run ci`: check:tools passes only when mise.lock is committed, and check:shape says what is left.");
}
