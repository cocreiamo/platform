import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { notElastic } from "./elastic.ts";
import { lostEverywhere } from "./shape.ts";
import { runInTest } from "../lib/run-in-test.ts";

/** What the check says of a repository with these files. */
function said(files: Record<string, string>, check = notElastic): string[] {
    const folder = mkdtempSync(join(tmpdir(), "elastic-"));
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(folder, path)), { recursive: true });
        writeFileSync(join(folder, path), text);
    }
    runInTest("git", ["init", "--quiet"], { cwd: folder });
    const losses = check(folder);
    rmSync(folder, { recursive: true });
    return losses;
}

const task = (run: string) => ({ "mise.toml": `[tasks.test]\nrun = ${JSON.stringify(run)}\n` });
const step = (run: string) => ({ ".github/workflows/lifecycle.yml": `jobs:\n  one:\n    steps:\n      - run: ${run}\n` });

function refuses(files: Record<string, string>, says: RegExp): void {
    const losses = said(files);
    assert.equal(losses.length, 1, losses.join("\n"));
    assert.match(losses[0]!, says);
}

function accepts(files: Record<string, string>): void {
    assert.deepEqual(said(files), []);
}

test("a number of workers written in a command is refused, with the file, the line and what to write instead", () => {
    assert.deepEqual(said(task("node --test --test-concurrency=8 'tests/*.ts'")), [
        "mise.toml:2: `--test-concurrency=8` starts 8 at a time on every machine, small or large: write `--test-concurrency=$(mise run workers <kind>)`, where <kind> is one of check, node-test, php-test, tofu, measure-pages, or `--test-concurrency=$(mise run workers --cpu <n> --memory <MiB>)` with what one of them costs. In a TypeScript command, the number that `mise run workers` writes",
    ]);
    refuses(step("mise run --jobs 4 check"), /^\.github\/workflows\/lifecycle\.yml:4: `--jobs 4` starts 4 at a time on every machine, small or large: write `--jobs \$\(mise run workers <kind>\)`/);
    refuses(task("vendor/bin/paratest --processes 6"), /`--processes 6`/);
    refuses(task("npx playwright test --workers=3"), /`--workers=3`/);
    refuses(task("npx jest --maxWorkers=2"), /`--maxWorkers=2`/);
    refuses(task("npx vitest --max-workers 12"), /`--max-workers 12`/);
    refuses(task("zstd --threads=16 site.tar"), /`--threads=16`/);
    refuses({ "action.yml": "runs:\n  using: composite\n  steps:\n    - run: bazel build --jobs=32 //...\n      shell: bash\n" }, /^action\.yml:4: `--jobs=32`/);
});

test("a command written as a list of words, as lib/run.ts takes it, is read as well", () => {
    refuses({ "mise-tasks/test.ts": `#!/usr/bin/env node\nrun("node", ["--test", "--test-concurrency", "4"]);\n` }, /^mise-tasks\/test\.ts:2: `--test-concurrency 4`/);
    refuses({ "mise.toml": `[task_config]\nincludes = ["commands"]\n`, "commands/build.ts": `run("mise", ["run", "--jobs", "3", "build:*"]);\n` }, /^commands\/build\.ts:1: `--jobs 3`/);
});

test("the short form of make and of those that took it from make is refused, after their name only", () => {
    refuses(task("make -j8 all"), /^mise\.toml:2: `-j8` starts 8 at a time on every machine, small or large: write `-j\$\(mise run workers <kind>\)`/);
    refuses(task("make -C docs -j 4"), /`-j 4`.*write `-j \$\(mise run workers <kind>\)`/);
    refuses(task("ninja -j16"), /`-j16`/);
    refuses(task("bazel build -j 2 //..."), /`-j 2`/);
    // Other programs mean other things by it.
    accepts(task("tar -c -j 3 files"));
    accepts(task("jq -j 2 file.json"));
});

test("a number given through the environment is refused", () => {
    refuses(task("MISE_JOBS=4 mise run check"), /^mise\.toml:2: `MISE_JOBS=4` starts 4 at a time on every machine, small or large: write `MISE_JOBS=\$\(mise run workers <kind>\)`/);
    refuses({ ".github/workflows/lifecycle.yml": "jobs:\n  one:\n    env:\n      GOMAXPROCS: 8\n" }, /^\.github\/workflows\/lifecycle\.yml:4: `GOMAXPROCS: 8`/);
    refuses({ "mise.toml": `[env]\nMISE_JOBS = "2"\n` }, /^mise\.toml:2: `MISE_JOBS = 2`/);
});

test("a file of commands that `includes` names is read as mise.toml is", () => {
    refuses({ "mise.toml": `[task_config]\nincludes = ["site/tasks.toml"]\n`, "site/tasks.toml": `["site:build"]\nrun = "make -j8"\n` }, /^site\/tasks\.toml:2: `-j8`/);
});

test("one at a time fits every machine, and a number that the machine gives is no fixed number", () => {
    accepts(task("node --test --test-concurrency=1 'tests/*.ts'"));
    accepts(task("mise run --jobs 1 build:*"));
    accepts(task("make -j1"));
    accepts(step("MISE_JOBS=1 mise run check"));
    accepts(task("node --test --test-concurrency=$(mise run workers node-test) 'tests/*.ts'"));
    accepts(task("mise run --jobs $(mise run workers --cpu 1 --memory 800) build:*"));
    accepts(step("make -j$(nproc)"));
    accepts(step("make -j ${{ inputs.jobs }}"));
    accepts({ "mise-tasks/check.ts": `run("mise", ["run", "--jobs", String(workers(machine(), costs.check, "check")), "check:*"]);\n` });
});

test("what is no number of workers is left alone", () => {
    // Operations that wait for a service, a number that is not about the machine: inherited/costs.ts says why.
    accepts(task("tofu plan -parallelism=2"));
    // The jobs of GitHub, a version, a port, words that only look like a flag.
    accepts({ ".github/workflows/lifecycle.yml": "jobs:\n  one:\n    strategy:\n      max-parallel: 3\n    steps:\n      - run: mise run ci\n" });
    accepts(task("serve --port 8080 --no-jobs --jobs-file 4.txt"));
    accepts(task("tool --threads-per-core 2 --jobs=4.5x --workers=auto"));
    // A comment, and a file that is no command.
    accepts({ "mise.toml": `# mise run --jobs 4 check would start 4\n[tasks.test]\nrun = "node --test"\n`, "README.md": "Run `make -j8`.\n", "src/build.ts": `run("make", ["-j8"]);\n` });
});

test("the code of others that .copied lists is skipped", () => {
    accepts({ ".copied": "upstream/\n", "upstream/.github/workflows/build.yml": "jobs:\n  one:\n    steps:\n      - run: make -j8\n", "upstream/action.yml": "runs:\n  steps:\n    - run: make -j8\n" });
});

test("it is part of what check:shape asks of every repository, and of the platform itself", () => {
    const lost = said({ ".gitignore": ".claude/\n", "mise.toml": `[settings]\nlockfile_platforms = ["linux-x64"]\n\n[tasks.test]\nrun = "node --test --test-concurrency=8"\n` }, lostEverywhere);
    assert.equal(lost.length, 1, lost.join("\n"));
    assert.match(lost[0]!, /^mise\.toml:5: `--test-concurrency=8`/);
    assert.deepEqual(notElastic(join(import.meta.dirname, "..")), []);
});
