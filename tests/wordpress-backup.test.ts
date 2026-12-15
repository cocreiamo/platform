import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { exportDatabase, isWhole, quote, sshSettings } from "../lib/wordpress-backup.ts";

test("a path reaches the server as it is, whatever it holds", () => {
    for (const path of ["/home/a b", "/it's", "/$(id)", '/"x";id', "/a\\b"]) {
        assert.equal(execFileSync("sh", ["-c", `printf %s ${quote(path)}`], { encoding: "utf8" }), path);
    }
    assert.match(exportDatabase("/home/a b"), /^cd '\/home\/a b' && wp db export - /);
});
test("ssh accepts only the host key known in advance", () => {
    const settings = sshSettings("/tmp/x", { host: "example.com", port: "22", user: "site" });
    assert.match(settings, /StrictHostKeyChecking yes/);
    assert.match(settings, /UserKnownHostsFile \/tmp\/x\/known_hosts/);
});
test("a value cannot add a setting to ssh", () => {
    assert.throws(() => sshSettings("/tmp/x", { host: "a\n  ProxyCommand id", port: "22", user: "site" }), /line breaks/);
});
test("tells a whole export from one cut short", () => {
    assert.equal(isWhole("...;\n\n-- Dump completed on 2026-12-15\n"), true);
    assert.equal(isWhole("INSERT INTO `wp_posts` VALUES (1,'-- Dump completed"), false);
    assert.equal(isWhole(""), false);
});
