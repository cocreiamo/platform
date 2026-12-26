// Moves a repository to a breaking release of the platform: the same steps for every repository, from any release
// that is still supported, and a second run changes nothing. It says what it took away, what it kept and why, and
// what is left for a person. It does not commit.
//
// It moves a repository whole or not at all. It reads and decides first. Then it writes the new mise.toml and asks
// mise for the lock: the one step that needs the network, and so the one that fails for a reason outside. If mise
// fails, mise.toml and mise.lock are put back as they were, and nothing else was written yet. A run that stops leaves
// the repository as it was, and the next run moves it. The lock is never taken away: mise writes it over the old one.
//
// It began as a Python script that moved the first repositories to v6. It does what the script did, but where the
// script was wrong: the tests say where, each with "the script".
//
// Each step names the release that brought it. A step may be deleted 30 days after that release was published: no
// supported repository is older than that. Steps 2, 6, 7, 9, 10, 11 and 12 are for every release and stay: 2, 6 and 11
// write the tag of the release, and read a commit with its version too until v9 is 30 days old; 12 writes the line
// that a repository made before v10 lacks, and that one made later can lose.
//
// It imports nothing that `npm ci` brings: a repository runs it from a fresh checkout of the release.
import { chmodSync, existsSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { devNull } from "node:os";
import { join } from "node:path";
import { lockPlatforms, lockPlatformsSetting } from "../lib/lock-platforms.ts";
import { run } from "../lib/run.ts";
import { Failure } from "../lib/task.ts";

/**
 * The breaking releases that a repository can still be on the wrong side of, by their major: what this command does
 * for each, or why it has nothing to do. Somebody writes the line with the release, having asked what it breaks in a
 * repository. A release `vN.0.0` of the platform with no line here is refused (release/breaking.ts), and so is one
 * for which fixtures.ts has no repository `v<N-1>`, as the release before left it, for the tests to move.
 * A line may be deleted with its steps, 30 days after its release.
 */
export const breakingReleases: Record<number, string> = {
    5: "steps 1, 4 and 9: one include of the platform, Node as a tool of the repository, a lock of its own tools alone",
    6: "steps 3, 5 and 8: the inherited check of the licences, without the tools that only the repository's own check used, and each workflow of its own declared",
    7: "nothing: it breaks only a repository that runs Composer, and check:shape says there which lines to write",
    8: "step 10: the tools are locked for Linux alone",
    9: "steps 2, 6 and 11: the platform is named by the tag of its release, no longer by a commit: in the include of mise.toml, in the call of lifecycle.yml, and in every other call of a workflow of the platform. By hand: a change of resources.yaml that takes a resource away, or changes one so that it is made again, is refused until `destroys` in resources.yaml names the resource; the refusal says the word to write Where an organization named a runner of its own, every job of a private repository now runs on it, the jobs with a credential too: the brokers of the organization must accept that runner for a private repository before this release is followed. `main-green` and the workflow that moved it are gone: main is what the merge queue verified",
    10: "step 12: `.gitignore` gets the line `.claude/`, where git does not ignore that folder already: check:shape refuses a repository that does not ignore it, or that tracks a file under it. By hand, where the command says that a file under `.claude/` is tracked: `git rm -r --cached .claude`. By hand, from now on: a pull request with a commit named `fix` changes a file of tests, or says in a commit why it has none, on a line of its own, `No-test: <the reason>`; the inherited check:tested refuses it otherwise, before a push and in the merge queue, and says the same. A pull request that is open with such a commit needs the test or the line before it can merge",
};

/**
 * How a repository named the release it followed until v9: the commit, and the version in a comment. From v9 it is
 * the tag (inherited/shape.ts says why, at `Place`). Both are read, and the tag is written.
 */
const BY_COMMIT = "[0-9a-f]{40}";

/**
 * The Node that step 4 gives a repository that names none: the one that the commands of this release run on, read
 * from the mise.toml of the platform beside this folder. No version is written here, so none is left behind.
 */
export const NODE = /^node = "(\d+\.\d+\.\d+)"$/m.exec(readFileSync(join(import.meta.dirname, "../mise.toml"), "utf8"))![1]!;
const RELEASE = "v\\d+\\.\\d+\\.\\d+";

/** The tools that only the check of the licences used, each with the words that show somebody else uses it. */
const TOOLS_OF_REUSE = [["pipx:reuse", "reuse"], ["uv", "uvx?"], ["python", "python3?|pip3?"]] as const;

/** Files that say a repository holds Python of its own, whatever their folder. */
const PYTHON_PROJECT_FILES = ["pyproject.toml", "uv.lock", "requirements.txt"];

/**
 * Moves the repository in `repository` to the release that the checkout in `platform` is at.
 * `say` gets each line for the person: what was taken away, what was kept, what is left to do. It gets them when the
 * repository is moved, and none when it is not.
 */
export function migrate(repository: string, platform: string, say: (line: string) => void = console.log): void {
    /** The lines for the person, kept until the files are written: a run that stops took nothing away. */
    const lines: string[] = [];
    const note = (line: string) => void lines.push(line);
    const here = (path: string) => join(repository, path);
    /** A text file with the line ends of Unix, whatever it had: what is written back has only those. */
    const read = (path: string) => readFileSync(here(path), "utf8").replace(/\r\n?/g, "\n");
    const git = (args: string[], accept = [0]) => run("git", args, { cwd: repository, capture: true, accept }).output;

    const described = run("git", ["-C", platform, "describe", "--tags", "--exact-match"], { capture: true, accept: [0, 128] });
    if (described.status !== 0) throw new Failure(`The platform in ${platform} is not at a release: check out the tag of the release`);
    const version = described.output.trim();
    if (!new RegExp(`^${RELEASE}$`).test(version)) throw new Failure(`The platform in ${platform} is at the tag ${version}, which is not a release: check out the tag of a release, as v1.2.3`);
    if (!existsSync(here("mise.toml"))) throw new Failure("No mise.toml here: run this in the folder of the repository");

    // 0. mise reads the mise.toml of a repository only when a person trusted it: a fresh clone is not. This changes
    //    what mise remembers of the person, not a file of the repository.
    run("mise", ["trust", "-q"], { cwd: repository });

    let miseToml = read("mise.toml");
    // 1. (v5) One include of the platform, not two.
    miseToml = miseToml.replace(/include = \[\n\s*"git::https:\/\/github\.com\/cocreiamo\/platform\.git\/\/inherited\/mise\.toml\?ref=[0-9a-f]{40}",[^\n]*\n\]\n/g, "");
    // 2. The include of the commands names the release by its tag (v9: no longer by a commit).
    const howNamed = "by the tag of a release, or by a commit with its version beside it";
    const commandsRef = new RegExp(`(platform\\.git//inherited/tasks\\?ref=)(?:${BY_COMMIT}", # v\\S+|${RELEASE}",)`, "g");
    if ([...miseToml.matchAll(commandsRef)].length !== 1) throw new Failure(`mise.toml must include inherited/tasks of the platform once, ${howNamed}`);
    miseToml = miseToml.replace(commandsRef, (_, before: string) => `${before}${version}",`);
    // 3. (v6) The check of the licences is inherited: take away the command that runs `reuse lint`, under any name,
    //    with the comment above it and one of the two empty lines around it.
    for (const [block] of [...miseToml.matchAll(/^(?:#[^\n]*\n)*\[tasks\.[^\]\n]+\]\n(?:(?!\[)[^\n]+\n)*\n?/gm)]) {
        if (!/\breuse(?:@\S+)? lint\b/.test(block)) continue;
        miseToml = miseToml.replace(block, () => "");
        note(`mise.toml: took away ${block.split("]")[0]!.split("[").at(-1)}`);
    }
    // 4. (v5) Node is a tool of the repository.
    if (!/^node\s*=/m.test(miseToml)) {
        const node = `# The inherited commands run on it.\nnode = "${NODE}"\n`;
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
    /**
     * Folders to delete at the end: what mise keeps beside the lock for a tool that left. The one of Lighthouse CI is
     * the platform's since v5, unless the repository names that tool itself.
     */
    const gone = /^"npm:@lhci\/cli"\s*=/m.test(miseToml) ? [] : [".mise/locks/npm-lhci-cli"];
    for (const { tool, line, users } of decided) {
        if (users.length > 0) {
            note(`mise.toml: kept ${tool}, used by ${users.slice(0, 5).join(", ")}`);
            continue;
        }
        miseToml = miseToml.replace(line, "");
        note(`mise.toml: took away ${tool}`);
        if (tool === "pipx:reuse") gone.push(".mise/locks/pipx-reuse");
        // What told uv which Python to take goes with uv, and [env] with it when nothing else is there.
        const setting = /^(?:#[^\n]*\n)*UV_PYTHON_PREFERENCE\s*=[^\n]*\n/gm;
        if (tool === "uv" && setting.test(miseToml)) {
            miseToml = miseToml.replace(setting, "").replace(/^\[env\]\n(?:\n|(?=\[)|(?![^]))/m, "");
            note("mise.toml: took away UV_PYTHON_PREFERENCE of [env]");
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
    if (before !== lockPlatformsSetting) note(`mise.toml: the tools are locked for ${lockPlatforms.join(", ")}${before === undefined ? "" : `, no longer for ${before.split("=")[1]!.trim()}`}`);
    miseToml = `${miseToml.replace(/\n+$/, "")}\n`;

    // 6. The call of the workflow names the release by its tag (v9: no longer by a commit).
    const workflow = ".github/workflows/lifecycle.yml";
    if (!existsSync(here(workflow))) throw new Failure(`No ${workflow} here: cocreiamo/template has it`);
    const workflowRef = new RegExp(`(cocreiamo/platform/\\.github/workflows/lifecycle\\.yml@)(?:${BY_COMMIT} # v\\S+|${RELEASE}(?![\\w.-]))`, "g");
    const lifecycle = read(workflow);
    if ([...lifecycle.matchAll(workflowRef)].length !== 1) throw new Failure(`${workflow} must call lifecycle.yml of the platform once, ${howNamed}`);

    // 11. (v9) Every other workflow of the platform that a workflow of the repository calls by a commit with its
    //     version is named by the same tag: the brokers admit a job by the tag that called it. A commit with no
    //     version beside it is somebody's choice, and stays: check:shape accepts a commit there.
    const otherRef = new RegExp(`(uses:\\s*cocreiamo/platform/\\.github/workflows/[\\w.-]+@)${BY_COMMIT} # v\\S+`, "g");
    const others = readdirSync(here(".github/workflows")).sort()
        .filter((name) => /\.ya?ml$/.test(name) && `.github/workflows/${name}` !== workflow)
        .map((name) => ({ path: `.github/workflows/${name}`, was: read(`.github/workflows/${name}`) }))
        .map(({ path, was }) => ({ path, was, text: was.replace(otherRef, (_, before: string) => `${before}${version}`) }))
        .filter(({ was, text }) => text !== was);
    for (const { path } of others) note(`${path}: the platform is named by the tag ${version}, no longer by a commit`);

    // 7. The files that are the same everywhere, read from the release.
    const same = ["SECURITY.md", ".github/workflows/scorecard.yml"].map((path) => ({ path, bytes: readFileSync(join(platform, path)), mode: statSync(join(platform, path)).mode & 0o7777 }));

    // 8. (v6) A workflow that only this repository has is declared with its reason. The reason is a person's: the line
    //    is written without one, and check:shape fails on it until somebody writes it or moves the workflow to a command.
    const declared = existsSync(here(".github/own-workflows")) ? read(".github/own-workflows") : "";
    const own = readdirSync(here(".github/workflows")).sort()
        .filter((name) => !["lifecycle.yml", "scorecard.yml"].includes(name) && !declared.split("\n").some((each) => each.startsWith(`${name}:`)));
    if (own.length > 0) note(`.github/own-workflows: WRITE THE REASON after the colon, or move the workflow to a command: ${own.join(", ")}`);

    // 12. (v10) Git ignores `.claude/`, the folder that Claude Code keeps for one person on one machine: the line is
    //     added to .gitignore where git does not ignore the folder already, by any pattern (inherited/shape.ts asks
    //     git the same way, and says why). A file under it that git tracks is left for a person: taking a file out of
    //     a repository is not for a command to decide.
    const ignoreFile = ".gitignore";
    const ignored = existsSync(here(ignoreFile)) ? read(ignoreFile) : "";
    const claudeIgnored = run("git", ["-c", `core.excludesFile=${devNull}`, "check-ignore", "--quiet", "--no-index", ".claude/any-file"], { cwd: repository, capture: true, accept: [0, 1] }).status === 0;
    if (!claudeIgnored) note(`${ignoreFile}: added the line \`.claude/\`: git ignores the folder that Claude Code keeps for one person on one machine`);
    const claudeTracked = git(["ls-files", "--", ".claude"]).trim().split("\n").filter(Boolean);
    if (claudeTracked.length > 0) note(`.claude/: RUN \`git rm -r --cached .claude\`: git tracks ${claudeTracked.slice(0, 5).join(", ")}${claudeTracked.length > 5 ? ` and ${claudeTracked.length - 5} more` : ""}, and check:shape refuses a file there`);

    // 9. The lock holds the tools of the repository only (v5: the lock of Lighthouse CI is the platform's), for the
    //    platforms of step 10 only. A plain `mise lock` over the old lock does both: it takes away the tools and the
    //    platforms that the new mise.toml no longer names, and keeps the version and the packages that each other tool
    //    was locked at. With `--platform` it would keep the platforms that left; over no lock it would lock every tool
    //    again at what is newest today (seen with mise 2026.12.8; mise-lock.test.ts asks the real mise again at each
    //    run of the tests). So the lock is not deleted first, and a repository is never left without one. mise reads
    //    mise.toml in the folder, so that file is written before mise is asked, and put back with the lock if mise
    //    fails: they are the two files changed so far.
    const asItWas = { "mise.toml": readFileSync(here("mise.toml")), "mise.lock": existsSync(here("mise.lock")) ? readFileSync(here("mise.lock")) : undefined };
    writeFileSync(here("mise.toml"), miseToml);
    try {
        run("mise", ["trust", "-q"], { cwd: repository });
        run("mise", ["lock"], { cwd: repository });
        if (!existsSync(here("mise.lock"))) throw new Failure("mise lock ended well and made no mise.lock");
    } catch (failure) {
        for (const [path, bytes] of Object.entries(asItWas)) {
            if (bytes === undefined) rmSync(here(path), { force: true });
            else writeFileSync(here(path), bytes);
        }
        throw failure;
    }

    // From here on nothing asks anything of the outside: these are writes in the folder.
    writeFileSync(here(workflow), lifecycle.replace(workflowRef, (_, before: string) => `${before}${version}`));
    for (const { path, text } of others) writeFileSync(here(path), text);
    for (const { path, bytes, mode } of same) {
        writeFileSync(here(path), bytes);
        chmodSync(here(path), mode);
    }
    if (!claudeIgnored) writeFileSync(here(ignoreFile), `${ignored === "" || ignored.endsWith("\n") ? ignored : `${ignored}\n`}.claude/\n`);
    if (own.length > 0) writeFileSync(here(".github/own-workflows"), declared + own.map((name) => `${name}:\n`).join(""));
    for (const folder of gone) rmSync(here(folder), { recursive: true, force: true });
    for (const folder of [".mise/locks", ".mise"]) {
        if (statSync(here(folder), { throwIfNoEntry: false })?.isDirectory() && readdirSync(here(folder)).length === 0) rmdirSync(here(folder));
    }
    for (const line of lines) say(line);
    say("Now: read `git diff`, `git add` the files by name (new: SECURITY.md, scorecard.yml, own-workflows; gone: .mise/locks), commit, and run `mise run ci`: check:tools passes only when mise.lock is committed, and check:shape says what is left.");
}
