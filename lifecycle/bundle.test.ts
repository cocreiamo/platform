import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { bundle, BUNDLE } from "./bundle.ts";

const root = join(import.meta.dirname, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");

test("the file that Read runs is what `mise run lifecycle:bundle` writes today", async () => {
    const { text } = await bundle();
    assert.ok(text === read(BUNDLE), `${BUNDLE} is not what lifecycle/read.ts and what it imports give now: run \`mise run lifecycle:bundle\` and commit the file`);
    assert.equal((await bundle()).text, text, "written twice, it is the same file");
    assert.match(read("mise.toml"), /\[tasks\."lifecycle:read"\]\n.*\nrun = "node lifecycle\/bundled\/read\.js"\n/, "the job runs the one file, not read.ts");
});

test("REUSE.toml names the licence of every package that is inside the file, and no other", async () => {
    const { packages } = await bundle();
    assert.ok(packages.includes("yaml") && packages.includes("ajv"), packages.join(", "));
    const licences = new Set(packages.map((name) => (JSON.parse(read(`node_modules/${name}/package.json`)) as { license: string }).license));
    const annotation = /\[\[annotations\]\]\npath = "lifecycle\/bundled\/read\.js"\n[^]*?SPDX-License-Identifier = "(.*)"/.exec(read("REUSE.toml"));
    assert.deepEqual(annotation?.[1]?.split(" AND ").sort(), ["LicenseRef-Cocreiamo", ...licences].sort());
    // Each package is named beside its notice, in the lines above the annotation or in its copyright.
    const said = read("REUSE.toml");
    for (const name of packages) assert.ok(said.includes(name), `REUSE.toml does not name ${name}, which is inside ${BUNDLE}`);
});

/** A repository with two commits, where the second changed these files, and a folder that holds the one file alone. */
function alone(resources: string, changed: string[]): { folder: string; project: string } {
    const folder = mkdtempSync(join(tmpdir(), "read-alone-"));
    copyFileSync(join(root, BUNDLE), join(folder, "read.js"));
    const project = mkdtempSync(join(tmpdir(), "read-project-"));
    const git = (...args: string[]) => spawnSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: project });
    git("init", "--quiet", "--initial-branch=main");
    writeFileSync(join(project, "first"), "");
    git("add", "--all");
    git("commit", "--quiet", "--message=first");
    if (resources !== "") writeFileSync(join(project, "resources.yaml"), resources);
    for (const file of changed) if (file !== "resources.yaml") writeFileSync(join(project, file), "changed");
    git("add", "--all");
    git("commit", "--quiet", "--message=second");
    return { folder, project };
}
const run = ({ folder, project }: { folder: string; project: string }, env: Record<string, string>) => {
    const output = join(folder, "output");
    writeFileSync(output, "");
    // Away from this repository: no node_modules is above the file, and no package can be found.
    const result = spawnSync(process.execPath, ["read.js"], { cwd: folder, encoding: "utf8", env: { PATH: process.env.PATH, PROJECT: project, GITHUB_OUTPUT: output, ...env } });
    return { status: result.status, said: result.stdout + result.stderr, answers: Object.fromEntries(readFileSync(output, "utf8").split("\n").filter(Boolean).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)])) };
};
const SITE = "version: 1\ndomain: { name: a.example, records: {} }\npublish:\n  site: { built-files: _site, worker: a-www }\n";

test("the one file runs with no package installed, and answers as read.ts would", () => {
    const main = run(alone(SITE, ["resources.yaml"]), { EVENT: "push", REF: "refs/heads/main", ACTOR: "trunk-io[bot]" });
    assert.equal(main.status, 0, main.said);
    assert.deepEqual([main.answers.verify, main.answers["built-files"], main.answers.provide, main.answers["publish-site"]], ["build", '{"site":"_site"}', "true", "a-www"]);
    const author = run(alone(SITE, ["resources.yaml"]), { EVENT: "pull_request", REF: "refs/pull/1/merge", ACTOR: "a-person", HEAD_REF: "feat/a-shop" });
    assert.deepEqual([author.answers.verify, author.answers.provide], ["nothing", "true"]);
    const queue = run(alone(SITE, ["resources.yaml"]), { EVENT: "pull_request", REF: "refs/pull/2/merge", ACTOR: "trunk-io[bot]", HEAD_REF: "trunk-merge/pr-1/0a1b" });
    assert.deepEqual([queue.answers.verify, queue.answers.provide], ["all", ""]);
    const nothingDeclared = run(alone("", ["README.md"]), { EVENT: "push", REF: "refs/heads/main", ACTOR: "trunk-io[bot]" });
    assert.deepEqual([nothingDeclared.status, nothingDeclared.answers.verify], [0, "nothing"]);
});

test("the one file refuses a resources.yaml that is wrong, with the place, and answers nothing", () => {
    const wrong = run(alone(SITE.replace("worker:", "wroker:"), ["resources.yaml"]), { EVENT: "pull_request", REF: "refs/pull/2/merge", ACTOR: "trunk-io[bot]", HEAD_REF: "trunk-merge/pr-1/0a1b" });
    assert.equal(wrong.status, 1);
    assert.match(wrong.said, /resources\.yaml is not right:\n[^]*publish\.site: .*\(wroker\)/);
    assert.deepEqual(wrong.answers, {});
    const noEvent = run(alone(SITE, []), {});
    assert.equal(noEvent.status, 1);
    assert.match(noEvent.said, /Set: EVENT, REF, ACTOR/);
});
