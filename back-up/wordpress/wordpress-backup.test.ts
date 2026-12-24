import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { runInTest } from "../../lib/run-in-test.ts";
import { storeWithPretended } from "../../lib/fake-platform.ts";
import { tool } from "../../lib/tool.ts";
import { quote, readAddress, sshSettings } from "../../lib/website-hosting.ts";
import { exportDatabase, isWhole, openStorage } from "./wordpress-backup.ts";

test("a path reaches the server as it is, whatever it holds", () => {
    for (const path of ["/home/a b", "/it's", "/$(id)", '/"x";id', "/a\\b"]) {
        assert.equal(runInTest("sh", ["-c", `printf %s ${quote(path)}`]).stdout, path);
    }
    assert.match(exportDatabase("/home/a b"), /^cd '\/home\/a b' && /);
});
test("reads the address of a site", () => {
    assert.deepEqual(readAddress("ssh://site@203.0.113.7:2222/home/site/public_html/"), { host: "203.0.113.7", port: "2222", user: "site", path: "/home/site/public_html" });
    assert.equal(readAddress("ssh://site@example.com/www").port, "22");
    for (const wrong of ["", "example.com", "https://site@example.com/www", "ssh://example.com/www", "ssh://site@example.com", "ssh://site:word@example.com/www"]) {
        assert.throws(() => readAddress(wrong), /Write the address/, wrong);
    }
});
test("ssh accepts only the host key known in advance", () => {
    const settings = sshSettings("/tmp/x", readAddress("ssh://site@example.com/www"));
    assert.match(settings, /StrictHostKeyChecking yes/);
    assert.match(settings, /UserKnownHostsFile \/tmp\/x\/known_hosts/);
});
test("a value cannot add a setting to ssh", () => {
    assert.throws(() => readAddress("ssh://a%0A%20ProxyCommand%20id@example.com/www"), /line breaks/);
});
test("tells a whole export from one cut short", () => {
    assert.equal(isWhole("...;\n\n-- Dump completed on 2026-12-15\n"), true);
    assert.equal(isWhole("INSERT INTO `wp_posts` VALUES (1,'-- Dump completed"), false);
    assert.equal(isWhole(""), false);
});
test("the storage is the one the broker names", () => {
    assert.throws(() => openStorage({ WEBSITE_BACKUP_PASSWORD: "p" }), /CLOUDFLARE_R2_ACCESS_KEY_ID/);
    assert.throws(() => openStorage({}), /WEBSITE_BACKUP_PASSWORD/);
});

/** A site on a pretended server: ssh runs the command here, and mysqldump prints an export. restic and rsync are the real ones. */
function pretendSite(t: { after(body: () => void): void }) {
    const root = mkdtempSync(join(tmpdir(), "wordpress-backup-test-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const [programs, home, job] = ["programs", "home", "job"].map((name) => join(root, name)) as [string, string, string];
    const site = join(home, "public html");
    for (const folder of [programs, job, join(site, "wp-content/uploads"), join(site, "wp-content/cache")]) mkdirSync(folder, { recursive: true });
    const program = (name: string, body: string) => {
        writeFileSync(join(programs, name), `#!/bin/sh\n${body}\n`);
        chmodSync(join(programs, name), 0o755);
    };
    // ssh -F <settings> wordpress <command>. The server is another machine, with programs of its own: those below,
    // an rsync, and what every machine has.
    const store = storeWithPretended("conda:openssh", "ssh", `PATH="${programs}:${dirname(tool("rsync", "conda:rsync"))}:/usr/bin:/bin"; cd "${home}"; shift 3; exec sh -c "$*"`);
    // wp config get <name>
    program("wp", `case "$3" in DB_HOST) echo 127.0.0.1:3307;; DB_PASSWORD) echo "it's \\$ecret";; *) echo "the $3";; esac`);
    program("mysqldump", `[ "$MYSQL_PWD" = "it's \\$ecret" ] && printf '%s\\n' "$@" > "${root}/arguments" && cat "${root}/database.sql"`);
    writeFileSync(join(root, "database.sql"), "INSERT 'città';\n-- Dump completed on 2026-12-15\n");
    writeFileSync(join(site, "wp-config.php"), "<?php // settings");
    writeFileSync(join(site, "wp-content/uploads/a photo.jpg"), "photo");
    writeFileSync(join(site, "wp-content/cache/page.html"), "cache");
    const call = (name: string, more: Record<string, string> = {}) => {
        const done = runInTest(process.execPath, [join(import.meta.dirname, name)], {
            env: {
                ...store,
                PATH: process.env.PATH, HOME: root, RUNNER_TEMP: job, WEBSITE_BACKUP_FOLDER: join(root, "copies"), GITHUB_OUTPUT: join(root, "output"),
                GITHUB_REPOSITORY: "example/site", WEBSITE_ADDRESS: `ssh://site@example.com${site.replace(" ", "%20")}`, WEBSITE_HOST_KEY: "ssh-ed25519 AAAA",
                WEBSITE_HOSTING_SSH_KEY: "the-private-key", WEBSITE_BACKUP_PASSWORD: "the-password", RESTORE_DAY: "latest", ...more,
            },
        });
        const { output } = done;
        assert.doesNotMatch(output, /the-private-key|the-password/);
        assert.deepEqual(readdirSync(job), [], "the job leaves nothing behind");
        return { status: done.status, output };
    };
    return {
        root, home, site,
        backUp: (more: Record<string, string> = {}) => call("back-up.ts", more),
        restore: (day = "latest", more: Record<string, string> = {}) => call("restore.ts", { RESTORE_DAY: day, ...more }),
    };
}

test("what is stored comes back the same, beside the site", (t) => {
    const { root, home, site, backUp, restore } = pretendSite(t);
    for (let time = 0; time < 2; time++) {
        const { status, output } = backUp();
        assert.equal(status, 0, output);
    }
    assert.equal(readFileSync(join(root, "output"), "utf8"), "new-archive=true\nnew-archive=false\n");
    assert.equal(readdirSync(join(root, "copies")).length, 1, "one archive a month");
    const given = readFileSync(join(root, "arguments"), "utf8").split("\n");
    for (const argument of ["--host=127.0.0.1", "--port=3307", "--user=the DB_USER", "the DB_NAME"]) assert.ok(given.includes(argument), argument);
    assert.doesNotMatch(given.join(), /ecret/, "the password is not an argument");
    writeFileSync(join(site, "wp-config.php"), "changed after the copy");

    const { status, output } = restore();
    assert.equal(status, 0, output);
    const copy = join(home, "restored-site-latest");
    assert.equal(statSync(copy).mode & 0o777, 0o700);
    assert.equal(readFileSync(join(copy, "wordpress-database.sql"), "utf8"), readFileSync(join(root, "database.sql"), "utf8"));
    assert.equal(readFileSync(join(copy, "files/wp-config.php"), "utf8"), "<?php // settings");
    assert.equal(readFileSync(join(copy, "files/wp-content/uploads/a photo.jpg"), "utf8"), "photo");
    assert.equal(existsSync(join(copy, "files/wp-content/cache")), false);
    assert.equal(readFileSync(join(site, "wp-config.php"), "utf8"), "changed after the copy");

    assert.equal(restore().status, 1, "an earlier restored copy is not overwritten");
    assert.match(restore("2001-01-01").output, /No copy for 2001-01-01\. Months with copies: \d{4}-\d{2}/);
});
test("an export cut short is a failure", (t) => {
    const { root, backUp } = pretendSite(t);
    writeFileSync(join(root, "database.sql"), "INSERT 'cit");
    const { status, output } = backUp();
    assert.equal(status, 1);
    assert.match(output, /The stored database is not complete/);
});
test("a folder without WordPress is a failure", (t) => {
    const { site, backUp } = pretendSite(t);
    rmSync(join(site, "wp-config.php"));
    const { status, output } = backUp();
    assert.equal(status, 1);
    assert.match(output, /holds no wp-config\.php/);
});
test("only adds to what is stored, and leaves no lock in it", (t) => {
    const { root, site, backUp } = pretendSite(t);
    assert.equal(backUp().status, 0);
    const archive = join(root, "copies", readdirSync(join(root, "copies"))[0]!);
    const stored = () => readdirSync(archive, { recursive: true, withFileTypes: true }).filter((each) => each.isFile()).map((each) => join(each.parentPath, each.name)).sort();
    const first = stored();
    const times = first.map((path) => statSync(path).mtimeMs);
    writeFileSync(join(site, "wp-content/uploads/another.jpg"), "another");
    assert.equal(backUp().status, 0);
    const second = stored();
    assert.ok(second.length > first.length);
    assert.deepEqual(first.filter((path) => !second.includes(path)), []);
    assert.deepEqual(first.map((path) => statSync(path).mtimeMs), times);
    assert.ok(!second.some((path) => path.includes("/locks/")));
});
test("an archive whose first upload was cut short is left alone, and another begins", (t) => {
    const { root, backUp, restore } = pretendSite(t);
    const broken = join(root, "copies", `${new Date().toISOString().slice(0, 7)}-01T0000`);
    mkdirSync(join(broken, "keys"), { recursive: true });
    writeFileSync(join(broken, "keys/old"), "a key without its archive");
    const { status, output } = backUp();
    assert.equal(status, 0, output);
    assert.equal(readdirSync(join(root, "copies")).length, 2);
    assert.equal(restore().status, 0);
});
// Learnt on 2026-12-24: a copy was looked for under the name of the repository, and a renamed repository found none.
test("a repository that got another name finds the copies made under the old one, and adds to the same archive", (t) => {
    const { root, home, site, backUp, restore } = pretendSite(t);
    const before = { GITHUB_REPOSITORY: "example/site-as-it-was-called" };
    assert.equal(backUp(before).status, 0);
    writeFileSync(join(site, "wp-config.php"), "changed after the copy");

    // No copy was made since the rename: the latest one is of the old name.
    const { status, output } = restore();
    assert.equal(status, 0, output);
    const copy = join(home, "restored-site-latest");
    assert.equal(readFileSync(join(copy, "wordpress-database.sql"), "utf8"), readFileSync(join(root, "database.sql"), "utf8"));
    assert.equal(readFileSync(join(copy, "files/wp-config.php"), "utf8"), "<?php // settings");

    const next = backUp();
    assert.equal(next.status, 0, next.output);
    assert.equal(readFileSync(join(root, "output"), "utf8"), "new-archive=true\nnew-archive=false\n");
    assert.equal(readdirSync(join(root, "copies")).length, 1, "the archive of the month is the same one");
    // Both names are in it, each on the copies of its time, and all of them are listed without asking for a name.
    const archive = join(root, "copies", readdirSync(join(root, "copies"))[0]!);
    const snapshots = runInTest("restic", ["snapshots", "--json", "--no-lock"], { env: { ...process.env, RESTIC_REPOSITORY: archive, RESTIC_PASSWORD: "the-password" } });
    assert.equal(snapshots.status, 0, snapshots.stderr);
    const hosts = (JSON.parse(snapshots.stdout) as { hostname: string }[]).map((each) => each.hostname);
    assert.deepEqual(hosts.sort(), ["site", "site", "site-as-it-was-called", "site-as-it-was-called"]);
});
