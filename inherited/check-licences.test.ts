// check:licences runs the reuse that mise.lock of the platform records, the real one: no test here fetches it, the
// job and this computer have it installed. reuse must read a file's encoding, and by itself it asks libmagic, a
// library of the machine (the package `file`), which the runners of GitHub happen to have and a small runner has not.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const task = join(import.meta.dirname, "tasks/check/licences.ts");

/**
 * A folder for PYTHONPATH with a module `magic` that Python finds before the one reuse came with, and that ends as
 * python-magic ends on a machine without libmagic: `load_lib` of its loader.py raises this ImportError when no
 * libmagic.so opens. It leaves the file `asked` first, so a test can tell that reuse wanted the library at all.
 */
function machineWithoutLibmagic(): { folder: string; asked: () => boolean } {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "no-libmagic-")));
    const asked = join(folder, "asked");
    writeFileSync(join(folder, "magic.py"), `open(${JSON.stringify(asked)}, "w").close()\nraise ImportError("failed to find libmagic.  Check your installation")\n`);
    return { folder, asked: () => existsSync(asked) };
}

/** Runs the check in a new repository with these files beside the text of its licence. */
function check(files: Record<string, string | Buffer>, env: NodeJS.ProcessEnv = {}): { status: number; output: string } {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "check-licences-")));
    mkdirSync(join(folder, "LICENSES"));
    writeFileSync(join(folder, "LICENSES/MIT.txt"), "Permission is hereby granted, free of charge, to any person obtaining a copy.\n");
    for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
    spawnSync("git", ["init", "--quiet"], { cwd: folder });
    spawnSync("git", ["add", "."], { cwd: folder });
    // NO_COLOR: in a job the programs write colours, and the tests read plain text.
    const result = spawnSync("node", [task], { cwd: folder, encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "", NO_COLOR: "1", ...env } });
    return { status: result.status ?? 1, output: result.stdout + result.stderr };
}

const licensed = "# SPDX-FileCopyrightText: 2026 Somebody\n# SPDX-License-Identifier: MIT\n";

test("the licences are checked on a machine without libmagic: reuse brings what reads the encoding of a file", () => {
    const machine = machineWithoutLibmagic();
    const { status, output } = check({ "licensed.sh": `${licensed}echo perché\n` }, { PYTHONPATH: machine.folder });
    assert.equal(status, 0, output);
    assert.match(output, /compliant with version .* of the REUSE Specification/);
});

test("a file without a licence fails on a machine without libmagic too, by its name", () => {
    const machine = machineWithoutLibmagic();
    const { status, output } = check({ "licensed.sh": licensed, "unlicensed.sh": "echo no licence\n" }, { PYTHONPATH: machine.folder });
    assert.equal(status, 1, output);
    assert.match(output, /unlicensed\.sh/);
});

test("reuse does not ask for libmagic where the machine has it: every machine reads the files in the same way", () => {
    const machine = machineWithoutLibmagic();
    // Latin-1, which is not UTF-8: the reader of the encoding has work to do.
    const { status, output } = check({ "licensed.sh": Buffer.concat([Buffer.from(licensed), Buffer.from("echo perch\xe9\n", "latin1")]) }, { PYTHONPATH: machine.folder });
    assert.equal(status, 0, output);
    assert.equal(machine.asked(), false, "reuse imported `magic`, which opens the libmagic of the machine");
});
