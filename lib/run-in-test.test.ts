import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import ts from "typescript";
import { environmentInTest, runInTest, runInTestBeside, startInTest } from "./run-in-test.ts";

const root = join(import.meta.dirname, "..");
const node = process.execPath;
/** A program that writes one thing it sees, as JSON. */
const seen = (expression: string, options: Parameters<typeof runInTest>[2] = {}) => JSON.parse(runInTest(node, ["-e", `console.log(JSON.stringify(${expression}))`], options).stdout) as unknown;

const colours = ["NO_COLOR", "FORCE_COLOR", "CLICOLOR_FORCE", "MISE_COLOR", "TERM"];
const ofColours = `Object.fromEntries(${JSON.stringify(colours)}.map((name) => [name, process.env[name]]))`;
const withoutColours = { NO_COLOR: "1", FORCE_COLOR: "0", CLICOLOR_FORCE: "0", MISE_COLOR: "0", TERM: "dumb" };

test("a program is asked for no colours, whatever the machine or the test says", () => {
    const asking = { FORCE_COLOR: "1", CLICOLOR_FORCE: "1", MISE_COLOR: "1", TERM: "xterm-256color", NO_COLOR: "" };
    for (const env of [undefined, { ...process.env, ...asking }, asking]) {
        assert.deepEqual(seen(ofColours, { env }), withoutColours);
        assert.deepEqual(seen(ofColours, { env, inAJob: true }), withoutColours);
    }
    // Node itself, the program of most tests, then writes plain text.
    assert.equal(seen("require('node:util').inspect('x', { colors: process.stdout.hasColors?.() ?? false })", { env: { ...process.env, ...asking } }), "'x'");
});

test("a program is not told that it is in a job, unless the test asks for a job", () => {
    const ofAJob = "[process.env.GITHUB_ACTIONS, process.env.CI]";
    const job = { ...process.env, GITHUB_ACTIONS: "true", CI: "true" };
    assert.deepEqual(seen(ofAJob, { env: job }), [null, null]);
    assert.deepEqual(seen(ofAJob, { env: { PATH: process.env.PATH } }), [null, null]);
    assert.deepEqual(seen(ofAJob, { env: { PATH: process.env.PATH }, inAJob: true }), ["true", "true"]);
    // What the machine says elsewhere stays: a test in a job still finds its tools.
    assert.equal(environmentInTest({ PATH: "/bin", GITHUB_ACTIONS: "true" }).PATH, "/bin");
});

test("what a program writes comes back as text, apart and together, with how it ended", () => {
    assert.deepEqual(runInTest(node, ["-e", "console.log('out'); console.error('err'); process.exit(3)"]), { status: 3, stdout: "out\n", stderr: "err\n", output: "out\nerr\n" });
    assert.equal(runInTest(node, ["-e", "process.kill(process.pid, 'SIGKILL')"]).status, 1);
});

test("a program never has the terminal of the test: it reads what the test gives, or nothing", () => {
    const terminals = "[process.stdin.isTTY ?? false, process.stdout.isTTY ?? false, process.stderr.isTTY ?? false]";
    assert.deepEqual(seen(terminals), [false, false, false]);
    const read = "require('node:fs').readFileSync(0, 'utf8')";
    assert.equal(seen(read), "");
    assert.equal(seen(read, { input: "given" }), "given");
});

test("a program that is not there fails the test, and is not taken for one that ended badly", () => {
    assert.throws(() => runInTest("no-such-program-of-ours"), /no-such-program-of-ours did not start/);
});

test("a program that the test does not wait for is given the same, and ends the same way", async () => {
    const all = `console.log(JSON.stringify([process.env.FORCE_COLOR, process.env.TERM, process.env.GITHUB_ACTIONS ?? null, process.stdin.isTTY ?? false, require("node:fs").readFileSync(0, "utf8")])); console.error("err"); process.exit(3)`;
    const env = { ...process.env, FORCE_COLOR: "1", GITHUB_ACTIONS: "true" };
    assert.deepEqual(await runInTestBeside(node, ["-e", all], { env }), { status: 3, stdout: '["0","dumb",null,false,""]\n', stderr: "err\n", output: '["0","dumb",null,false,""]\nerr\n' });
    assert.equal((await runInTestBeside(node, ["-e", all], { env, input: "given", inAJob: true })).stdout, '["0","dumb","true",false,"given"]\n');
    await assert.rejects(runInTestBeside("no-such-program-of-ours"), /no-such-program-of-ours did not start/);
});

test("a program that goes on beside the test gets the same environment and no terminal", async () => {
    const child = startInTest(node, ["-e", `process.exit(process.env.FORCE_COLOR === "0" && process.env.GITHUB_ACTIONS === undefined && !process.stdout.isTTY ? 7 : 1)`], { env: { ...process.env, FORCE_COLOR: "1", GITHUB_ACTIONS: "true" } });
    assert.equal(await new Promise((ended) => child.on("close", ended)), 7);
});

// The rule. A test file, or a file that fakes something for the tests, starts no program itself.

const HELPER = "lib/run-in-test.ts";
/** The modules that start a program another way: Node's own, and the one of the commands, which shows what the program writes. */
const refused = (from: string, name: string) => /^(?:node:)?child_process$/.test(name) || (name.startsWith(".") && relative(root, resolve(root, dirname(from), name)) === "lib/run.ts");

/** Why this file may not stay as it is, one line for each place; nothing when it starts programs through the helper or not at all. */
function startsAProgramItself(path: string, text: string): string[] {
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    const helper = relative(dirname(path), HELPER);
    const instead = `write \`import { runInTest } from "${helper.startsWith(".") ? helper : `./${helper}`}";\` and \`runInTest(program, [words], { cwd, env })\`, which asks the program for no colours and gives it no terminal`;
    const found: string[] = [];
    const visit = (each: ts.Node): void => {
        const named = ts.isImportDeclaration(each) || ts.isExportDeclaration(each) ? each.moduleSpecifier
            : ts.isCallExpression(each) && (each.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(each.expression) && each.expression.text === "require")) ? each.arguments[0]
            : undefined;
        if (named !== undefined && ts.isStringLiteralLike(named) && refused(path, named.text)) {
            found.push(`${path}:${source.getLineAndCharacterOfPosition(each.getStart()).line + 1}: a test takes \`${named.text}\` and starts a program itself. Take the line away, and ${instead}`);
        }
        ts.forEachChild(each, visit);
    };
    visit(source);
    return found;
}

test("a test file that starts a program itself is refused, with the line to write instead", () => {
    const cases: [string, string, RegExp[]][] = [
        ["release/a.test.ts", `import { spawnSync } from "node:child_process";\nspawnSync("mise", ["ls"]);\n`, [/^release\/a\.test\.ts:1: a test takes `node:child_process` .* write `import \{ runInTest \} from "\.\.\/lib\/run-in-test\.ts";` and `runInTest\(program, \[words\], \{ cwd, env \}\)`/]],
        ["lib/a.test.ts", `import assert from "node:assert/strict";\nimport { execFileSync, spawn } from "child_process";\n`, [/^lib\/a\.test\.ts:2: .*from "\.\/run-in-test\.ts"/]],
        ["services/vitals/a.test.ts", `const { execSync } = await import("node:child_process");\nconst more = require("node:child_process");\n`, [/a\.test\.ts:1: .*"\.\.\/\.\.\/lib\/run-in-test\.ts"/, /a\.test\.ts:2: /]],
        // run of lib/run.ts shows what the program writes on the terminal of the test, with the colours of the machine.
        ["lifecycle/a.test.ts", `import { run } from "../lib/run.ts";\n`, [/^lifecycle\/a\.test\.ts:1: a test takes `\.\.\/lib\/run\.ts`/]],
        ["lib/fake-thing.ts", `import { run } from "./run.ts";\n`, [/^lib\/fake-thing\.ts:1: /]],
        // The helper, another file called run.ts, and a program that a test writes as text for a repository it plays.
        ["release/a.test.ts", `import { runInTest } from "../lib/run-in-test.ts";\nimport { run } from "./run.ts";\nconst command = \`\nimport { spawnSync } from "node:child_process";\nrequire("node:child_process").spawn("x");\n\`;\n`, []],
    ];
    for (const [path, text, expected] of cases) {
        const lines = startsAProgramItself(path, text);
        assert.equal(lines.length, expected.length, `${path}: ${lines.join("\n")}`);
        expected.forEach((each, index) => assert.match(lines[index]!, each));
    }
});

test("no test file of this repository, and no file that fakes something for them, starts a program itself", () => {
    // Where `mise run test` looks for tests, and the fakes beside them.
    const files = globSync(["*/*.test.ts", "*/*/*.test.ts", "*/fake-*.ts", "*/*/fake-*.ts"], { cwd: root, exclude: (name) => name === "node_modules" }).sort();
    assert.ok(files.includes("lib/run-in-test.test.ts") && files.includes("lib/fake-platform.ts"), "the test files were not found: this test would read nothing");
    assert.deepEqual(files.flatMap((path) => startsAProgramItself(path, readFileSync(join(root, path), "utf8"))), []);
});
