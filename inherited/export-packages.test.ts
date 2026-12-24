import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { exportPackages } from "./export-packages.ts";

const write = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
};

/** A `vendor` as Composer leaves it: its own files, and one package that git checked out, whose authors export no tests. */
function vendor(t: TestContext) {
    const root = mkdtempSync(join(tmpdir(), "export-packages-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const [from, to, checkout] = [join(root, "vendor"), join(root, "built/vendor"), join(root, "vendor/somebody/package")];
    write(join(from, "autoload.php"), "<?php // autoload");
    write(join(from, "composer/installed.json"), "{}");
    write(join(checkout, "Package.php"), "<?php // the package");
    write(join(checkout, "test/PackageTest.php"), "<?php // a test");
    write(join(checkout, "phpunit.xml.dist"), "<phpunit/>");
    write(join(checkout, ".gitattributes"), "/test export-ignore\n/.gitattributes export-ignore\n/phpunit.xml.dist export-ignore\n");
    const git = (...args: string[]) => spawnSync("git", ["-c", "user.name=Somebody", "-c", "user.email=somebody@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: checkout, encoding: "utf8" });
    git("init", "--quiet");
    git("add", ".");
    git("commit", "--quiet", "--message", "feat: a package");
    return { from, to, checkout, read: (path: string) => readFileSync(join(to, path), "utf8") };
}

test("a package that git checked out is written as its authors export it, and the other files as they are", (t) => {
    // Seen in a WordPress project (2026-12-24): with Composer installing from the source, the built theme gained the
    // 136 files of tests of one package, and would have held its .git.
    const { from, to, read } = vendor(t);
    assert.deepEqual(exportPackages(from, to), ["somebody/package"]);
    assert.deepEqual(readdirSync(join(to, "somebody/package")), ["Package.php"]);
    assert.equal(read("somebody/package/Package.php"), "<?php // the package");
    assert.equal(read("autoload.php"), "<?php // autoload");
    assert.equal(read("composer/installed.json"), "{}");
});

test("what is exported is the commit, not a file that somebody changed after git checked it", (t) => {
    const { from, to, checkout, read } = vendor(t);
    write(join(checkout, "Package.php"), "<?php // changed on this machine");
    write(join(checkout, "added.php"), "<?php // added on this machine");
    exportPackages(from, to);
    assert.equal(read("somebody/package/Package.php"), "<?php // the package");
    assert.equal(existsSync(join(to, "somebody/package/added.php")), false);
});

test("what was there before is replaced", (t) => {
    const { from, to } = vendor(t);
    write(join(to, "old/package/Old.php"), "<?php // of the build before");
    exportPackages(from, to);
    assert.equal(existsSync(join(to, "old")), false);
});

test("a folder with no checkout is copied whole, and a folder that is not there is a failure", (t) => {
    const { from, to, checkout } = vendor(t);
    rmSync(join(checkout, ".git"), { recursive: true });
    assert.deepEqual(exportPackages(from, to), []);
    assert.equal(existsSync(join(to, "somebody/package/test/PackageTest.php")), true);
    assert.throws(() => exportPackages(join(from, "nowhere"), to), /There is no .*nowhere to export/);
});
