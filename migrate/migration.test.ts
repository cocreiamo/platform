// The migration moves each repository of fixtures.ts to a release. It replaces a Python script: for v2, v4, v5,
// workflows-of-its-own and python-of-its-own the expectations below were compared, byte for byte, with what that script
// wrote and printed. Where the script was wrong the command differs, and the test says "the script".
// mise is a fake here: it records how it was called, and `mise lock` writes a lock. No test fetches anything.
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { type Files, repositories } from "./fixtures.ts";
import { breakingReleases, migrate, NODE } from "./migration.ts";
import { runInTest } from "../lib/run-in-test.ts";

const temporary = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `${name}-`)));
const write = (folder: string, files: Files) => {
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(folder, path)), { recursive: true });
        writeFileSync(join(folder, path), text);
    }
};
const git = (folder: string, ...args: string[]) => {
    const done = runInTest("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { cwd: folder });
    assert.equal(done.status, 0, `git ${args[0]}: ${done.output}`);
    return done.stdout.trim();
};
const committed = (folder: string, message: string) => {
    git(folder, "add", ".");
    git(folder, "commit", "--quiet", "--allow-empty", "--message", message);
};

// The fake mise. `trust` and `lock` are all the migration asks of it; anything else is a failure of the test.
// It locks only in a folder that it was asked to trust, as mise does. Its lock says which platforms line it read in
// mise.toml, so a lock of the old mise.toml cannot pass for one of the new, and it records whether a lock was there.
const programs = temporary("programs");
const calls = join(programs, "calls");
writeFileSync(join(programs, "mise"), `#!/bin/sh
echo "$PWD: $*" >> "${calls}"
case "$*" in
  "trust -q") ;;
  "lock")
    grep -qxF "$PWD: trust -q" "${calls}" || { echo "Config files in $PWD/mise.toml are not trusted" >&2; exit 1; }
    test ! -f mise.lock || echo "$PWD: mise.lock was there" >> "${calls}"
    test "$FAKE_MISE" != "cannot lock" || exit 1
    test "$FAKE_MISE" != "cannot lock, and leaves half a lock" || { echo "half a lock" > mise.lock; exit 1; }
    echo "the tools of the repository, locked again for $(grep '^lockfile_platforms' mise.toml)" > mise.lock ;;
  *) exit 2 ;;
esac
`);
chmodSync(join(programs, "mise"), 0o755);
process.env.PATH = `${programs}:${process.env.PATH}`;

const SAME_EVERYWHERE = { "SECURITY.md": "The security policy of this release.\n", ".github/workflows/scorecard.yml": "name: the scorecard of this release\n" };

/** A checkout of the platform at a release: the files that are the same everywhere, and with `command` the migration itself, with the mise.toml that it reads its Node from. */
function platformAt(version: string, { command = false } = {}): { folder: string; commit: string } {
    const folder = temporary("platform");
    write(folder, SAME_EVERYWHERE);
    if (command) for (const each of ["migrate/migrate.ts", "migrate/migration.ts", "lib/lock-platforms.ts", "lib/run.ts", "lib/task.ts", "mise.toml"]) cpSync(join(import.meta.dirname, "..", each), join(folder, each), { recursive: true });
    git(folder, "init", "--quiet");
    committed(folder, "a release");
    git(folder, "tag", version);
    return { folder, commit: git(folder, "rev-parse", "HEAD") };
}

/** A repository with these files, all committed. */
function repository(files: Files): string {
    const folder = temporary("repository");
    write(folder, files);
    git(folder, "init", "--quiet");
    committed(folder, "before");
    return folder;
}

/** Every file of the folder with its text, as fixtures.ts writes them. */
function filesOf(folder: string): Files {
    const found: Files = {};
    const look = (inside: string) => {
        for (const entry of readdirSync(inside, { withFileTypes: true })) {
            if (entry.name === ".git") continue;
            if (entry.isDirectory()) look(join(inside, entry.name));
            else found[relative(folder, join(inside, entry.name))] = readFileSync(join(inside, entry.name), "utf8");
        }
    };
    look(folder);
    return found;
}

const release = platformAt("v6.0.0");
const NOW = "Now: read `git diff`, `git add` the files by name (new: SECURITY.md, scorecard.yml, own-workflows; gone: .mise/locks), commit, and run `mise run ci`: check:tools passes only when mise.lock is committed, and check:shape says what is left.";
const LOCK = 'the tools of the repository, locked again for lockfile_platforms = ["linux-x64"]\n';
const LINUX = 'mise.toml: the tools are locked for linux-x64, no longer for ["linux-x64", "macos-arm64"]';

/** Moves the fixture to the release. Gives what it printed and the files it left. */
function moved(name: string): { folder: string; printed: string[]; files: Files } {
    const folder = repository(repositories[name]!);
    const printed: string[] = [];
    migrate(folder, release.folder, (line) => printed.push(line));
    return { folder, printed, files: filesOf(folder) };
}

/** What every repository has after it: the tag of the release in its two places, the files that are the same everywhere, a lock made again. */
const afterEvery = (name: string): Files => ({
    ...repositories[name]!,
    ...SAME_EVERYWHERE,
    ".github/workflows/lifecycle.yml": repositories[name]![".github/workflows/lifecycle.yml"]!.replace(/@(?:[0-9a-f]{40} # v[0-9.]+|v[0-9.]+)/, "@v6.0.0"),
    "mise.lock": LOCK,
    ".gitignore": `${repositories[name]![".gitignore"] ?? ""}.claude/\n`,
});
const CLAUDE = ".gitignore: added the line `.claude/`: git ignores the folder that Claude Code keeps for one person on one machine";
const without = (files: Files, ...gone: string[]): Files => Object.fromEntries(Object.entries(files).filter(([path]) => !gone.includes(path)));

const START = `# What is not here is inherited: https://github.com/cocreiamo/platform/blob/main/inherited/README.md
min_version = "2026.12.5"

[settings]
experimental = true
lockfile = true
lockfile_platforms = ["linux-x64"]

[task_config]
includes = [
  "mise-tasks",
  "git::https://github.com/cocreiamo/platform.git//inherited/tasks?ref=v6.0.0",
]
`;
const PLATFORM_LOCK = ".mise/locks/npm-lhci-cli/0.15.1/package.json";

for (const name of ["v2", "v4"]) {
    test(`a repository on ${name} gets one include, its own Node, the inherited check of the licences, and a lock of its own tools`, () => {
        const { printed, files } = moved(name);
        assert.deepEqual(printed, ['mise.toml: took away tasks."check:licences"', "mise.toml: took away uv", LINUX, CLAUDE, NOW]);
        assert.deepEqual(files, {
            ...without(afterEvery(name), PLATFORM_LOCK),
            "mise.toml": `${START}\n[tools]\n# The inherited commands run on it.\nnode = "${NODE}"\n`,
        });
    });
}

test("a repository on v5 keeps the Node it names", () => {
    const { printed, files } = moved("v5");
    assert.deepEqual(printed, ['mise.toml: took away tasks."check:licences"', "mise.toml: took away uv", LINUX, CLAUDE, NOW]);
    assert.deepEqual(files, { ...afterEvery("v5"), "mise.toml": `${START}\n[tools]\nnode = "26.15.0"\n` });
});

for (const name of ["v6", "v7"]) {
    test(`a repository on ${name}, which this command moved before, only gets the platforms it is locked for`, () => {
        const { printed, files } = moved(name);
        assert.deepEqual(printed, [LINUX, CLAUDE, NOW]);
        assert.deepEqual(files, { ...afterEvery(name), "mise.toml": `${START}\n[tools]\n# The inherited commands run on it.\nnode = "${NODE}"\n` });
    });
}

const INCLUDE = '  "git::https://github.com/cocreiamo/platform.git//inherited/tasks?ref=';
const CALL = "    uses: cocreiamo/platform/.github/workflows/lifecycle.yml@";
const V8 = "204526a8558a6a72342e9a9406384df31d59c65d";

test("a repository on v8 gets the platform named by the tag of the release in its two places, in place of the commit and its comment, and nothing else", () => {
    const before = repositories.v8!;
    assert.ok(before["mise.toml"]!.includes(`${INCLUDE}${V8}", # v8.2.1\n`));
    assert.ok(before[".github/workflows/lifecycle.yml"]!.includes(`${CALL}${V8} # v8.2.1\n`));
    const { printed, files } = moved("v8");
    assert.deepEqual(printed, [CLAUDE, NOW]);
    const expected: Files = { ...afterEvery("v8"), "mise.toml": `${START}\n[tools]\n# The inherited commands run on it.\nnode = "${NODE}"\n` };
    assert.deepEqual(files, expected);
    assert.ok(files["mise.toml"]!.includes(`${INCLUDE}v6.0.0",\n`));
    assert.ok(files[".github/workflows/lifecycle.yml"]!.includes(`${CALL}v6.0.0\n`));
    // No commit is left in either file, and no version in a comment that the next release would leave behind.
    for (const path of ["mise.toml", ".github/workflows/lifecycle.yml"]) assert.doesNotMatch(files[path]!, /[0-9a-f]{40}|# v\d/, path);
});

test("a repository that names the platform by a tag already is moved to the tag of a later release", () => {
    const { folder } = moved("v8");
    committed(folder, "moved");
    const later = platformAt("v6.1.0");
    const printed: string[] = [];
    migrate(folder, later.folder, (line) => printed.push(line));
    assert.deepEqual(printed, [NOW]);
    const files = filesOf(folder);
    assert.ok(files["mise.toml"]!.includes(`${INCLUDE}v6.1.0",\n`), files["mise.toml"]);
    assert.ok(files[".github/workflows/lifecycle.yml"]!.includes(`${CALL}v6.1.0\n`), files[".github/workflows/lifecycle.yml"]);
});

test("every other workflow of the platform that the repository calls by a commit with its version is named by the same tag; a commit with no version is left alone", () => {
    const name = "other-workflows-of-the-platform";
    const { printed, files } = moved(name);
    assert.deepEqual(printed, [
        ".github/workflows/publish-status.yml: the platform is named by the tag v6.0.0, no longer by a commit",
        ".github/workflows/share-vitals.yml: the platform is named by the tag v6.0.0, no longer by a commit",
        CLAUDE,
        NOW,
    ]);
    const at = (file: string) => /@(.*)\n/.exec(files[`.github/workflows/${file}.yml`]!)![1];
    assert.equal(at("publish-status"), "v6.0.0");
    assert.equal(at("share-vitals"), "v6.0.0");
    // Somebody wrote that commit for a reason that a version does not say: check:shape accepts a commit there.
    assert.equal(files[".github/workflows/restore.yml"], repositories[name]![".github/workflows/restore.yml"]);
});

test("a repository on v9 gets the line `.claude/` at the end of its .gitignore, and nothing else but the tag of the release", () => {
    const { folder, printed, files } = moved("v9");
    assert.deepEqual(printed, [CLAUDE, NOW]);
    const expected: Files = { ...afterEvery("v9"), "mise.toml": `${START}\n[tools]\n# The inherited commands run on it.\nnode = "${NODE}"\n` };
    assert.deepEqual(files, expected);
    assert.equal(files[".gitignore"], "node_modules/\n.claude/\n");
    // Git is the judge, as in check:shape: a file placed in the folder is not a new file of the repository.
    write(folder, { ".claude/settings.local.json": "{}\n" });
    assert.doesNotMatch(git(folder, "status", "--porcelain"), /\.claude/);
});

test("a .gitignore that does not end with a new line, or that is not there, gets the line on a line of its own", () => {
    for (const [before, after] of [["node_modules/", "node_modules/\n.claude/\n"], [undefined, ".claude/\n"]] as const) {
        const folder = repository(before === undefined ? without(repositories.v9!, ".gitignore") : { ...repositories.v9!, ".gitignore": before });
        migrate(folder, release.folder, () => {});
        assert.equal(filesOf(folder)[".gitignore"], after);
    }
});

test("a .gitignore that makes git ignore .claude/ already, in other words, is left as it is; a line that a later one undoes is not enough", () => {
    for (const [before, after] of [["/.claude\n", "/.claude\n"], [".claude/\n", ".claude/\n"], [".claude/\n!.claude/\n", ".claude/\n!.claude/\n.claude/\n"]] as const) {
        const folder = repository({ ...repositories.v9!, ".gitignore": before });
        const printed: string[] = [];
        migrate(folder, release.folder, (line) => printed.push(line));
        assert.equal(filesOf(folder)[".gitignore"], after);
        assert.equal(printed.includes(CLAUDE), before !== after, printed.join("\n"));
    }
});

test("a file under .claude/ that git tracks is left where it is, and the line for the person says the command", () => {
    const folder = repository({ ...repositories.v9!, ".claude/settings.json": "{}\n" });
    const printed: string[] = [];
    migrate(folder, release.folder, (line) => printed.push(line));
    assert.deepEqual(printed, [CLAUDE, ".claude/: RUN `git rm -r --cached .claude`: git tracks .claude/settings.json, and check:shape refuses a file there", NOW]);
    assert.equal(filesOf(folder)[".claude/settings.json"], "{}\n");
    assert.equal(git(folder, "ls-files", "--", ".claude"), ".claude/settings.json");
});

test("a tag that is not a release of three numbers moves no repository: check:shape would refuse what it writes", () => {
    const candidate = platformAt("v6.1.0-rc.1");
    const folder = repository(repositories.v8!);
    assert.throws(() => migrate(folder, candidate.folder, () => {}), /is at the tag v6\.1\.0-rc\.1, which is not a release: check out the tag of a release, as v1\.2\.3/);
    assert.equal(git(folder, "status", "--porcelain"), "");
});

test("each breaking release that the migration names has the repository of the release before, which the tests here move", () => {
    // release/breaking.ts asks the same when a release is asked for. Every test below that reads
    // `repositories` moves each of them: twice, and with a mise that fails.
    const majors = Object.keys(breakingReleases).map(Number);
    assert.ok(majors.length > 0, "`breakingReleases` names no release");
    for (const major of majors) {
        assert.notEqual(breakingReleases[major]!.trim(), "", `the line of ${major} says nothing`);
        assert.ok(repositories[`v${major - 1}`], `\`breakingReleases\` names ${major}, and fixtures.ts has no repository \`v${major - 1}\`: add it, as v${major - 1} left a repository`);
    }
});

test("a workflow of its own is declared without a reason, which is left to a person; one declared already is left alone", () => {
    const { printed, files } = moved("workflows-of-its-own");
    assert.deepEqual(printed, [
        'mise.toml: took away tasks."check:licences"',
        "mise.toml: took away uv",
        LINUX,
        ".github/own-workflows: WRITE THE REASON after the colon, or move the workflow to a command: catalogs.yml",
        CLAUDE,
        NOW,
    ]);
    assert.equal(files[".github/own-workflows"], "pages.yml: the pages are published where the standard asks\ncatalogs.yml:\n");
    assert.equal(files[".github/workflows/catalogs.yml"], repositories["workflows-of-its-own"]![".github/workflows/catalogs.yml"]);
});

test("a check of the licences under another name goes away with reuse, its lock, and the uv and Python that only installed it", () => {
    const { printed, files } = moved("licences-its-own-way");
    // The script kept uv and Python here: it counted the uv.lock and the pyproject.toml of reuse, in .mise/locks, as
    // Python of the repository, and then deleted them. It also left the setting of uv in [env] with no uv to read it.
    assert.deepEqual(printed, [
        'mise.toml: took away tasks."check:licenses"',
        "mise.toml: took away pipx:reuse",
        "mise.toml: took away uv",
        "mise.toml: took away UV_PYTHON_PREFERENCE of [env]",
        "mise.toml: took away python",
        LINUX,
        CLAUDE,
        NOW,
    ]);
    assert.deepEqual(files, {
        ...without(afterEvery("licences-its-own-way"), PLATFORM_LOCK, ".mise/locks/pipx-reuse/6.3.0/uv.lock", ".mise/locks/pipx-reuse/6.3.0/pyproject.toml"),
        "mise.toml": `${START}\n[tools]\nnode = "26.15.0"\n\n[tasks.build]\ndescription = "The site in _site/"\nrun = "npx @11ty/eleventy"\n`,
    });
});

test("[env] stays when it holds something else, and the setting of uv stays when uv does", () => {
    const files = repositories["licences-its-own-way"]!;
    const more = repository({ ...files, "mise.toml": files["mise.toml"]!.replace("[env]\n", '[env]\nTZ = "Europe/Rome"\n') });
    migrate(more, release.folder, () => {});
    assert.match(filesOf(more)["mise.toml"]!, /\n\[env\]\nTZ = "Europe\/Rome"\n\n\[tasks\.build\]/);

    const used = repository({ ...files, "mise-tasks/convert.ts": "run('uv', ['run', 'convert.py']);\n" });
    const printed: string[] = [];
    migrate(used, release.folder, (line) => printed.push(line));
    assert.ok(printed.includes("mise.toml: kept uv, used by mise-tasks/convert.ts"), printed.join("\n"));
    assert.match(filesOf(used)["mise.toml"]!, /\nuv = "0\.13\.15"\n\n\[env\]\nUV_PYTHON_PREFERENCE = "only-system"\n/);
});

test("a mise.toml with no [tools] gets the table, with Node in it", () => {
    // The script stopped here, with "no [tools]".
    const { printed, files } = moved("no-tools-table");
    assert.deepEqual(printed, [LINUX, CLAUDE, NOW]);
    assert.equal(files["mise.toml"], `${START}\n[tools]\n# The inherited commands run on it.\nnode = "${NODE}"\n`);
});

test("uv and Python stay when the repository's own files use them, and the line says which", () => {
    const { printed, files } = moved("python-of-its-own");
    assert.deepEqual(printed, [
        'mise.toml: took away tasks."check:licences"',
        "mise.toml: kept uv, used by mise.toml, pyproject.toml, scripts/convert.py",
        "mise.toml: kept python, used by .github/workflows/catalogs.yml, pyproject.toml, scripts/convert.py",
        LINUX,
        ".github/own-workflows: WRITE THE REASON after the colon, or move the workflow to a command: catalogs.yml",
        CLAUDE,
        NOW,
    ]);
    assert.equal(files["mise.toml"], `${START}
[tasks.build]
description = "The catalogs, from the tables"
run = "uv run scripts/convert.py"

[tools]
# The inherited commands run on it.
node = "${NODE}"
python = "3.15.3"
uv = "0.13.15"
`);
    assert.equal(files[".github/own-workflows"], "catalogs.yml:\n");
});

for (const name of Object.keys(repositories)) {
    test(`a second run changes nothing: ${name}`, () => {
        const { folder, files } = moved(name);
        committed(folder, "after");
        const again: string[] = [];
        migrate(folder, release.folder, (line) => again.push(line));
        assert.deepEqual(filesOf(folder), files);
        assert.equal(git(folder, "status", "--porcelain"), "");
        assert.equal(again.at(-1), NOW);
        assert.equal(again.some((line) => line.includes("took away") || line.includes("WRITE THE REASON")), false, again.join("\n"));
    });
}

test("mise is asked to trust the mise.toml before anything else, then to lock over the lock that is there", () => {
    // The script was run in a fresh clone, which mise does not trust, and stopped at its first step: `mise lock`
    // fails there too. The fake refuses the same way. The migration deleted mise.lock before it asked mise for a new
    // one: a `mise lock` that failed left the repository without any.
    writeFileSync(calls, "");
    const { folder, files } = moved("v4");
    assert.equal(readFileSync(calls, "utf8"), `${folder}: trust -q\n${folder}: trust -q\n${folder}: lock\n${folder}: mise.lock was there\n`);
    assert.equal(files["mise.lock"], LOCK);
});

test("a file with the line ends of Windows is written back with those of Unix, as the script did", () => {
    const files = repositories.v4!;
    const folder = repository({ ...files, "mise.toml": files["mise.toml"]!.replaceAll("\n", "\r\n") });
    migrate(folder, release.folder, () => {});
    assert.equal(filesOf(folder)["mise.toml"], `${START}\n[tools]\n# The inherited commands run on it.\nnode = "${NODE}"\n`);
});

test("it stops with one line, and writes nothing, when the platform is not named where every repository names it", () => {
    const files = repositories.v4!;
    const noPin = repository({ ...files, "mise.toml": files["mise.toml"]!.replace(" # v4.0.0\n]\n\n[tasks", "\n]\n\n[tasks") });
    assert.throws(() => migrate(noPin, release.folder, () => {}), /mise\.toml must include inherited\/tasks of the platform once, by the tag of a release, or by a commit with its version beside it/);
    assert.equal(git(noPin, "status", "--porcelain"), "");

    const noCall = repository({ ...files, ".github/workflows/lifecycle.yml": "name: lifecycle\n" });
    assert.throws(() => migrate(noCall, release.folder, () => {}), /lifecycle\.yml must call lifecycle\.yml of the platform once, by the tag of a release, or by a commit with its version beside it/);
    assert.equal(git(noCall, "status", "--porcelain"), "");

    const notARelease = temporary("platform");
    write(notARelease, SAME_EVERYWHERE);
    git(notARelease, "init", "--quiet");
    committed(notARelease, "between two releases");
    const folder = repository(files);
    assert.throws(() => migrate(folder, notARelease, () => {}), /is not at a release/);
    assert.equal(git(folder, "status", "--porcelain"), "");
});

for (const failure of ["cannot lock", "cannot lock, and leaves half a lock"]) {
    for (const name of Object.keys(repositories)) {
        test(`when mise ${failure}, the repository is as it was, lock included, and the next run moves it: ${name}`, () => {
            // The network drops for minutes at times, and `mise lock` asks it for every tool.
            const folder = repository(repositories[name]!);
            const printed: string[] = [];
            process.env.FAKE_MISE = failure;
            try {
                assert.throws(() => migrate(folder, release.folder, (line) => printed.push(line)), /mise lock ended with 1/);
            } finally {
                delete process.env.FAKE_MISE;
            }
            assert.deepEqual(filesOf(folder), repositories[name]);
            assert.equal(git(folder, "status", "--porcelain"), "");
            // Nothing was taken away, so nothing says so.
            assert.deepEqual(printed, []);

            migrate(folder, release.folder, () => {});
            assert.deepEqual(filesOf(folder), moved(name).files);
        });
    }
}

test("when mise cannot lock, a mise.toml with the line ends of Windows is put back byte for byte, and a repository that had no lock has none", () => {
    const files = repositories.v4!;
    const windows = { ...files, "mise.toml": files["mise.toml"]!.replaceAll("\n", "\r\n") };
    const { "mise.lock": _, ...noLock } = files;
    for (const [failure, before] of [["cannot lock", windows], ["cannot lock, and leaves half a lock", noLock]] as const) {
        const folder = repository(before);
        process.env.FAKE_MISE = failure;
        try {
            assert.throws(() => migrate(folder, release.folder, () => {}), /mise lock ended with 1/);
        } finally {
            delete process.env.FAKE_MISE;
        }
        assert.deepEqual(filesOf(folder), before);
        assert.equal(git(folder, "status", "--porcelain"), "");
    }
});

test("the lock of Lighthouse CI stays where the repository names that tool itself", () => {
    const files = repositories.v4!;
    const folder = repository({ ...files, "mise.toml": files["mise.toml"]!.replace("[tools]\n", '[tools]\n"npm:@lhci/cli" = "0.15.1"\n') });
    migrate(folder, release.folder, () => {});
    assert.equal(filesOf(folder)[PLATFORM_LOCK], "{}\n");
});

test("the tools are locked for the platforms that the release declares: the line of mise.toml says so, and mise reads it there", () => {
    // v8 declares Linux alone. Until then every repository said Linux and macOS, and its mise.lock held both.
    const before = repositories.v5!["mise.toml"]!;
    assert.match(before, /^lockfile_platforms = \["linux-x64", "macos-arm64"\]$/m);
    const { folder, printed, files } = moved("v5");
    assert.match(files["mise.toml"]!, /^\[settings\]\nexperimental = true\nlockfile = true\nlockfile_platforms = \["linux-x64"\]$/m);
    assert.ok(printed.includes(LINUX), printed.join("\n"));
    assert.equal(files["mise.lock"], LOCK);
    // A second run has nothing to say of it.
    committed(folder, "moved");
    const again: string[] = [];
    migrate(folder, release.folder, (line) => again.push(line));
    assert.deepEqual(again, [NOW]);
});

test("a mise.toml that names no platform gets the line, in [settings] when it has one", () => {
    for (const [settings, expected] of [
        ["[settings]\nexperimental = true\n", /^\[settings\]\nlockfile_platforms = \["linux-x64"\]\nexperimental = true\n/m],
        ["", /^\[settings\]\nlockfile_platforms = \["linux-x64"\]\n\n\[task_config\]\n/m],
    ] as const) {
        const start = repositories.v5!["mise.toml"]!;
        const without = start.replace(/\[settings\]\n(?:(?!\[)[^\n]+\n)*/, settings);
        assert.doesNotMatch(without, /lockfile_platforms/);
        const folder = repository({ ...repositories.v5!, "mise.toml": without });
        const printed: string[] = [];
        migrate(folder, release.folder, (line) => printed.push(line));
        assert.match(filesOf(folder)["mise.toml"]!, expected);
        assert.ok(printed.includes("mise.toml: the tools are locked for linux-x64"), printed.join("\n"));
    }
});

test("a commit whose version has more than numbers, as one written before a release, is moved as well", () => {
    const start = repositories.v5!;
    const folder = repository({
        ...start,
        "mise.toml": start["mise.toml"]!.replace(/# v[0-9.]+/, "# v7.0.0-unreleased"),
        ".github/workflows/lifecycle.yml": start[".github/workflows/lifecycle.yml"]!.replace(/# v[0-9.]+/, "# v7.0.0-unreleased"),
    });
    migrate(folder, release.folder, () => {});
    const files = filesOf(folder);
    assert.ok(files["mise.toml"]!.includes(`${INCLUDE}v6.0.0",\n`), files["mise.toml"]);
    assert.ok(files[".github/workflows/lifecycle.yml"]!.includes(`${CALL}v6.0.0\n`), files[".github/workflows/lifecycle.yml"]);
});

test("the command runs from a fresh checkout of the release, with no package installed, and moves the folder it is run in", () => {
    const checkout = platformAt("v6.1.0", { command: true });
    assert.equal(existsSync(join(checkout.folder, "node_modules")), false);
    const folder = repository(repositories.v4!);
    const ran = runInTest(process.execPath, [join(checkout.folder, "migrate/migrate.ts")], { cwd: folder });
    assert.equal(ran.status, 0, ran.stderr);
    assert.equal(ran.stdout, `mise.toml: took away tasks."check:licences"\nmise.toml: took away uv\n${LINUX}\n${CLAUDE}\n${NOW}\n`);
    const files = filesOf(folder);
    assert.ok(files["mise.toml"]!.includes(`${INCLUDE}v6.1.0",\n`), files["mise.toml"]);
    assert.ok(files[".github/workflows/lifecycle.yml"]!.includes(`${CALL}v6.1.0\n`), files[".github/workflows/lifecycle.yml"]);
    assert.equal(files["SECURITY.md"], SAME_EVERYWHERE["SECURITY.md"]);
});
