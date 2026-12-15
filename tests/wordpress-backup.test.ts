import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { quote, readAddress, sshSettings } from "../lib/website-hosting.ts";
import { exportDatabase, isWhole, storageSettings } from "../lib/wordpress-backup.ts";

test("a path reaches the server as it is, whatever it holds", () => {
    for (const path of ["/home/a b", "/it's", "/$(id)", '/"x";id', "/a\\b"]) {
        assert.equal(execFileSync("sh", ["-c", `printf %s ${quote(path)}`], { encoding: "utf8" }), path);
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
test("the copies go in the space the broker names", () => {
    const settings = storageSettings({
        WEBSITE_BACKUP_PASSWORD: "p", CLOUDFLARE_R2_ACCESS_KEY_ID: "a", CLOUDFLARE_R2_SECRET_ACCESS_KEY: "b", CLOUDFLARE_R2_SESSION_TOKEN: "c",
        CLOUDFLARE_R2_ENDPOINT: "https://x.example", CLOUDFLARE_R2_BUCKET: "website-backups", CLOUDFLARE_R2_PREFIX: "42/",
    });
    assert.equal(settings.RESTIC_REPOSITORY, "s3:https://x.example/website-backups/42");
    assert.throws(() => storageSettings({ WEBSITE_BACKUP_PASSWORD: "p" }), /CLOUDFLARE_R2_ACCESS_KEY_ID/);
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
    // ssh -F <settings> wordpress <command>
    program("ssh", `cd "${home}"; shift 3; exec sh -c "$*"`);
    // wp config get <name>
    program("wp", `case "$3" in DB_HOST) echo 127.0.0.1:3307;; DB_PASSWORD) echo "it's \\$ecret";; *) echo "the $3";; esac`);
    program("mysqldump", `[ "$MYSQL_PWD" = "it's \\$ecret" ] && printf '%s\\n' "$@" > "${root}/arguments" && cat "${root}/database.sql"`);
    writeFileSync(join(root, "database.sql"), "INSERT 'città';\n-- Dump completed on 2026-12-15\n");
    writeFileSync(join(site, "wp-config.php"), "<?php // settings");
    writeFileSync(join(site, "wp-content/uploads/a photo.jpg"), "photo");
    writeFileSync(join(site, "wp-content/cache/page.html"), "cache");
    const call = (name: string, more: Record<string, string> = {}) => {
        const done = spawnSync(process.execPath, [resolve("mise-tasks", name)], {
            encoding: "utf8",
            env: {
                PATH: `${programs}:${process.env.PATH}`, HOME: root, RUNNER_TEMP: job, RESTIC_REPOSITORY: join(root, "copies"),
                GITHUB_REPOSITORY: "example/site", WEBSITE_ADDRESS: `ssh://site@example.com${site.replace(" ", "%20")}`, WEBSITE_HOST_KEY: "ssh-ed25519 AAAA",
                WEBSITE_HOSTING_SSH_KEY: "the-private-key", WEBSITE_BACKUP_PASSWORD: "the-password", KEEP_DAILY: "30", KEEP_MONTHLY: "12", RESTORE_DAY: "latest", ...more,
            },
        });
        const output = done.stdout + done.stderr;
        assert.doesNotMatch(output, /the-private-key|the-password/);
        assert.deepEqual(readdirSync(job), [], "the job leaves nothing behind");
        return { status: done.status, output };
    };
    return {
        root, home, site,
        backUp: () => call("back-up-wordpress-database-and-files-offsite.ts"),
        restore: (day = "latest") => call("restore-wordpress-database-and-files-beside-site.ts", { RESTORE_DAY: day }),
    };
}

test("what is stored comes back the same, beside the site", (t) => {
    const { root, home, site, backUp, restore } = pretendSite(t);
    for (let time = 0; time < 2; time++) {
        const { status, output } = backUp();
        assert.equal(status, 0, output);
    }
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
    assert.match(restore("2001-01-01").output, /No copy of the database for 2001-01-01/);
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
