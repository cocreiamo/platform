import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { storeWithPretended } from "../../lib/fake-platform.ts";
import { runInTestBeside } from "../../lib/run-in-test.ts";
import { tool } from "../../lib/tool.ts";

const write = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
};

/**
 * A site whose home page shows the stylesheet that is online, and breaks when that says so. ssh runs the command here.
 * rsync is the real one, of the platform.
 */
async function pretendSite(t: TestContext) {
    const root = mkdtempSync(join(tmpdir(), "publish-theme-test-"));
    const online = join(root, "home/public html/wp-content/themes/site-theme");
    const server = createServer((_, answer) => {
        const style = readFileSync(join(online, "theme/style.css"), "utf8");
        answer.statusCode = style === "breaks the site" ? 500 : 200;
        answer.end(`<link href="/wp-content/themes/site-theme/theme/style.css"> ${style}`);
    }).listen(0, "127.0.0.1");
    await new Promise((ready) => server.once("listening", ready));
    t.after(() => {
        server.close();
        rmSync(root, { recursive: true, force: true });
    });
    const program = (name: string, body: string) => {
        write(join(root, "programs", name), `#!/bin/sh\n${body}\n`);
        chmodSync(join(root, "programs", name), 0o755);
    };
    // ssh -F <settings> wordpress <command>. The server is another machine, with programs of its own: those below,
    // an rsync, and what every machine has.
    const store = storeWithPretended("conda:openssh", "ssh", `PATH="${root}/programs:${dirname(tool("rsync", "conda:rsync"))}:/usr/bin:/bin"; cd "${root}/home"; shift 3; exec sh -c "$*"`);
    program("wp", `case "$*" in *"option get home"*) echo http://127.0.0.1:${(server.address() as AddressInfo).port};; *) exit 1;; esac`);
    program("php", `! grep -q "not PHP" "$2" || { echo "Parse error in $2"; exit 255; }`);
    write(join(online, "theme/style.css"), "old");
    write(join(online, "theme/removed.php"), "<?php");
    write(join(root, "built/theme/style.css"), "new");
    write(join(root, "built/theme/functions.php"), "<?php");
    write(join(root, "built/vendor/autoload.php"), "<?php");
    mkdirSync(join(root, "job"));
    return {
        root, online,
        style: () => readFileSync(join(online, "theme/style.css"), "utf8"),
        build: (file: string, text: string) => write(join(root, "built", file), text),
        publish: (preview = false) => runInTestBeside(process.execPath, [join(import.meta.dirname, "publish.ts")], {
            env: {
                ...store,
                PATH: `${join(root, "machine")}:${process.env.PATH}`, HOME: root, RUNNER_TEMP: join(root, "job"), PATIENCE: "10", PREVIEW: String(preview),
                GITHUB_REPOSITORY: "example/site", WEBSITE_ADDRESS: `ssh://site@example.com${root}/home/public%20html`, WEBSITE_HOST_KEY: "ssh-ed25519 AAAA",
                WEBSITE_HOSTING_SSH_KEY: "the-private-key", THEME_FILES: join(root, "built"), COMMIT: "1111111111111111111111111111111111111111",
            },
        }),
    };
}

test("publishes the theme and keeps the previous one", async (t) => {
    const { root, online, style, publish } = await pretendSite(t);
    const { status, output } = await publish();
    assert.equal(status, 0, output);
    assert.equal(style(), "new");
    assert.equal(existsSync(join(online, "vendor/autoload.php")), true);
    assert.equal(existsSync(join(online, "theme/removed.php")), false);
    assert.equal(readFileSync(join(root, "home/previous-site-theme/theme/style.css"), "utf8"), "old");
    assert.equal(readFileSync(join(online, "version"), "utf8"), "1111111111111111111111111111111111111111\n", "the folder online says which commit it is of");
    assert.match(output, /Published: http:\/\/127\.0\.0\.1:\d+ \(1111111111111111111111111111111111111111\)/);
    assert.doesNotMatch(output, /the-private-key/);
    assert.equal((await publish()).status, 0, "it can run again");
});
test("copies with the rsync of the platform, not with the one that the machine has", async (t) => {
    const { root, style, publish } = await pretendSite(t);
    // The first rsync that PATH finds, as the one of a runner is.
    write(join(root, "machine/rsync"), "#!/bin/sh\necho the rsync of the machine\nexit 1\n");
    chmodSync(join(root, "machine/rsync"), 0o755);
    const { status, output } = await publish();
    assert.equal(status, 0, output);
    assert.doesNotMatch(output, /the rsync of the machine/);
    assert.equal(style(), "new");
});

test("puts the previous theme back when the site stops answering", async (t) => {
    const { online, style, build, publish } = await pretendSite(t);
    build("theme/style.css", "breaks the site");
    const { status, output } = await publish();
    assert.equal(status, 1);
    assert.match(output, /The previous theme is back, because after publishing the home page answers 500\. The site answers again/);
    assert.equal(style(), "old");
    assert.equal(existsSync(join(online, "theme/removed.php")), true);
});
test("PHP that does not parse never goes online", async (t) => {
    const { style, build, publish } = await pretendSite(t);
    build("theme/page.php", "not PHP");
    const { status, output } = await publish();
    assert.equal(status, 1);
    assert.match(output, /Parse error/);
    assert.equal(style(), "old");
});
test("a site that is already broken is left alone", async (t) => {
    const { online, publish } = await pretendSite(t);
    write(join(online, "theme/style.css"), "breaks the site");
    assert.match((await publish()).output, /Nothing was published, because the site already has a problem/);
});
test("a preview says what changes and publishes nothing", async (t) => {
    const { root, style, publish } = await pretendSite(t);
    const { status, output } = await publish(true);
    assert.equal(status, 0, output);
    assert.match(output, /removed\.php/);
    assert.equal(style(), "old");
    assert.equal(existsSync(join(root, "home/next-site-theme")), false);
});
test("an empty build is refused", async (t) => {
    const { root, publish } = await pretendSite(t);
    rmSync(join(root, "built/theme/style.css"));
    assert.match((await publish()).output, /The build wrote no theme\/style\.css/);
});
