// One environment: a command finds the tools that a lock names and the listed programs of the machine, and no other
// program, whatever the machine has. No test here reads the real machine: each makes a machine of its own, a folder
// of small programs that say their name.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { closed, folderOfTheMachine, machineAlone, notFound, ofTheMachine, programsOfTheMachine } from "./of-the-machine.ts";
import { runInTest } from "./run-in-test.ts";

/** What a runner of GitHub has and the runner of an organization has not. None may be listed, and none is found. */
const ONLY_ON_SOME_MACHINES = ["jq", "gh", "python3", "file", "docker", "google-chrome", "sudo", "apt-get", "ssh", "rsync", "php"];

/** A machine with these programs, each of which says its name; and where mise would keep its tools on it. */
function pretendMachine(programs: string[]) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "machine-")));
    const [bin, data, home] = ["usr/bin", "mise", "home"].map((name) => join(root, name)) as [string, string, string];
    for (const folder of [bin, join(data, "installs/locked/1.2.3/bin"), home]) mkdirSync(folder, { recursive: true });
    const program = (folder: string, name: string) => {
        writeFileSync(join(folder, name), `#!/bin/sh\necho "${name} of ${folder}"\n`);
        chmodSync(join(folder, name), 0o755);
    };
    for (const name of programs) program(bin, name);
    program(join(data, "installs/locked/1.2.3/bin"), "locked");
    const tools = join(data, "installs/locked/1.2.3/bin");
    return { bin, tools, env: { PATH: [tools, bin].join(delimiter), MISE_DATA_DIR: data, HOME: home, XDG_CACHE_HOME: undefined, XDG_DATA_HOME: undefined } as NodeJS.ProcessEnv };
}

/** Whether the environment finds a program by its name, and what the program then says. */
function started(name: string, env: NodeJS.ProcessEnv): string | undefined {
    try {
        return runInTest(name, [], { env }).stdout.trim();
    } catch {
        return undefined;
    }
}

/** What a command gets when it starts a program with `run` of lib/run.ts, on that machine: a command of its own, since no test starts a program itself. */
function run(program: string, env: NodeJS.ProcessEnv, options: { cwd?: string; ofTheComputer?: boolean } = {}): { status: number; stdout: string; stderr: string } {
    const command = `const { run } = await import(process.argv[1]); const { task } = await import(process.argv[2]); await task(() => void process.stdout.write(run(process.argv[3], [], { capture: true, ...JSON.parse(process.argv[4]) }).output));`;
    return runInTest(process.execPath, ["--input-type=module", "-e", command, join(import.meta.dirname, "run.ts"), join(import.meta.dirname, "task.ts"), program, JSON.stringify(options)], { env });
}

test("the list holds the base that every command needs, each package with its reason, and no name twice", () => {
    const list = ofTheMachine();
    const packages = list.packages.map((each) => each.package);
    for (const needed of ["dash", "bash", "coreutils", "git", "curl", "tar", "gzip", "xz-utils", "zstd", "unzip", "ca-certificates"]) assert.ok(packages.includes(needed), `${needed} is not in the list`);
    assert.deepEqual(packages, [...new Set(packages)], "a package is listed twice");
    const programs = programsOfTheMachine(list);
    assert.deepEqual(programs, [...new Set(programs)], "a program is listed twice");
    for (const each of [...list.packages, ...list.broughtByTheJob]) assert.ok(each.why.length > 20, `${JSON.stringify(each)} does not say why`);
    for (const needed of ["sh", "bash", "env", "git", "tar", "mise"]) assert.ok(programs.includes(needed), `${needed} is not a program of the list`);
});

test("what only some machines have is not in the list: it is a locked tool, or it is not there", () => {
    const programs = programsOfTheMachine();
    for (const name of ONLY_ON_SOME_MACHINES) assert.ok(!programs.includes(name), `${name} is listed: a command would find it on one machine and not on another`);
    const packages = ofTheMachine().packages.map((each) => each.package);
    for (const name of ["docker.io", "docker-ce", "jq", "gh", "file", "libmagic1t64", "sudo", "build-essential", "gcc", "openssh-client"]) assert.ok(!packages.includes(name), `the package ${name} is listed`);
});

test("a command finds the locked tools and the listed programs, and no other program that the machine has", () => {
    const machine = pretendMachine(["sh", "git", "tar", "mise", ...ONLY_ON_SOME_MACHINES]);
    const env = closed(machine.env);
    assert.equal(started("locked", env), `locked of ${machine.tools}`, "a tool that mise put on the PATH stays");
    for (const listed of ["git", "tar", "mise"]) assert.equal(started(listed, env), `${listed} of ${machine.bin}`, `${listed} is listed and on the machine`);
    for (const name of ONLY_ON_SOME_MACHINES) assert.equal(started(name, env), undefined, `${name} is on the machine, and no lock and no list names it`);
    // Two folders: the one of the tool, and the one that holds the listed programs alone.
    const folders = env.PATH!.split(delimiter);
    assert.deepEqual(folders.slice(0, -1), [machine.tools]);
    assert.deepEqual(readdirSync(folders.at(-1)!).filter((name) => !name.startsWith(".")).sort(), ["git", "mise", "sh", "tar"]);
});

test("a listed program that the machine does not have is not found, as on any machine without it", () => {
    const machine = pretendMachine(["sh"]);
    assert.equal(started("git", closed(machine.env)), undefined);
});

test("closing twice changes nothing: a command that a command starts finds the same programs", () => {
    const machine = pretendMachine(["sh", "git", "jq"]);
    const once = closed(machine.env);
    assert.equal(closed(once).PATH, once.PATH);
    assert.equal(started("git", closed(once)), `git of ${machine.bin}`);
});

test("mise is given the machine alone, since it adds its tools itself, and an empty file for the tools of the person", () => {
    const machine = pretendMachine(["sh", "mise", "jq"]);
    const env = machineAlone(machine.env);
    assert.equal(env.PATH!.includes(delimiter), false, "one folder");
    assert.equal(started("locked", env), undefined);
    assert.equal(started("mise", env), `mise of ${machine.bin}`);
    // The tools that a person installed for themselves (~/.config/mise/config.toml) are named by no lock of the repository.
    assert.equal(readFileSync(env.MISE_GLOBAL_CONFIG_FILE!, "utf8"), "");
    assert.equal(closed(machine.env).MISE_GLOBAL_CONFIG_FILE, env.MISE_GLOBAL_CONFIG_FILE);
});

test("the folder is made once for a machine, in the cache of the person, and holds links, never copies", () => {
    const machine = pretendMachine(["sh", "git"]);
    const folder = folderOfTheMachine(machine.env);
    assert.ok(folder.startsWith(join(machine.env.HOME!, ".cache", "cocreiamo-platform")), folder);
    assert.equal(folderOfTheMachine(machine.env), folder);
    assert.equal(realpathSync(join(folder, "git")), join(machine.bin, "git"));
    // Another machine, another folder.
    symlinkSync(join(machine.bin, "git"), join(machine.bin, "tar"));
    assert.notEqual(folderOfTheMachine(machine.env), folder);
});

test("a command that starts a program outside the list fails with one line: the program, and what to write", () => {
    const machine = pretendMachine(["sh", "jq"]);
    assert.equal(started("jq", machine.env), `jq of ${machine.bin}`, "the machine has it");
    const { status, stdout, stderr } = run("jq", machine.env);
    assert.equal(status, 1);
    assert.equal(stdout, "", "it did not run");
    // One line, and no stack.
    assert.equal(stderr, `${notFound("jq")}\n`);
    assert.match(stderr, /^`jq` is not a program that a command may start/);
    assert.match(stderr, /add it to `\[tools\]` of mise\.toml and run `mise lock`/);
    assert.match(stderr, /lib\/of-the-machine\.json of cocreiamo\/platform/);
});

test("a command starts a listed program and a locked tool by name, and any program by its path", () => {
    const machine = pretendMachine(["sh", "git", "jq"]);
    assert.equal(run("git", machine.env).stdout, `git of ${machine.bin}\n`);
    assert.equal(run("locked", machine.env).stdout, `locked of ${machine.tools}\n`);
    assert.equal(run(join(machine.bin, "jq"), machine.env).stdout, `jq of ${machine.bin}\n`);
});

test("a program of the computer of a person is found only when the call says that it is one", () => {
    const machine = pretendMachine(["sh", "systemctl"]);
    assert.match(run("systemctl", machine.env).stderr, /^`systemctl` is not a program that a command may start/);
    assert.equal(run("systemctl", machine.env, { ofTheComputer: true }).stdout, `systemctl of ${machine.bin}\n`);
});

test("a folder that is not there is still said as it is, and not as a missing program", () => {
    const machine = pretendMachine(["sh", "git"]);
    assert.match(run("git", machine.env, { cwd: join(machine.bin, "nowhere") }).stderr, /^git did not start/);
});

test("a job: the step that closes the PATH gives the next steps the folder of the machine, and says so", () => {
    const machine = pretendMachine(["sh", "bash", "git", "mise", ...ONLY_ON_SOME_MACHINES]);
    const file = join(machine.env.HOME!, "github-env");
    writeFileSync(file, "");
    const step = runInTest(process.execPath, [join(import.meta.dirname, "close-the-path.ts")], { env: { ...machine.env, GITHUB_ENV: file } });
    assert.equal(step.status, 0, step.stderr);
    const [name, folder] = readFileSync(file, "utf8").trimEnd().split("=") as [string, string];
    assert.equal(name, "PATH");
    assert.ok(existsSync(folder), folder);
    // GitHub puts in front of it what the job added itself: mise and the tools that mise installed.
    const next = { ...machine.env, PATH: [machine.tools, folder].join(delimiter) };
    for (const listed of ["bash", "git", "mise", "locked"]) assert.notEqual(started(listed, next), undefined, listed);
    for (const name of ONLY_ON_SOME_MACHINES) assert.equal(started(name, next), undefined, `${name} is found by a step`);
});

test("without the file of GitHub the step fails, and does not pass for having closed nothing", () => {
    const machine = pretendMachine(["sh"]);
    const step = runInTest(process.execPath, [join(import.meta.dirname, "close-the-path.ts")], { env: { ...machine.env, GITHUB_ENV: "" } });
    assert.equal(step.status, 1);
    assert.match(step.stderr, /GITHUB_ENV/);
});
