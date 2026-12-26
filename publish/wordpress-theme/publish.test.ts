import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { parse } from "yaml";
import { storeOfThisComputer } from "../../lib/fake-platform.ts";
import { runInTestBeside } from "../../lib/run-in-test.ts";
import { jobsFor } from "../../lifecycle/lifecycle.ts";
import { keep } from "../../verify/built-files/built-files.ts";

const write = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
};

/**
 * A site whose home page shows the stylesheet that is online, and breaks when that says so. ssh runs the command here.
 * rsync is the real one, of the platform. The folder of the theme has a name that nothing here is called by:
 * WordPress says which one it is.
 */
async function pretendSite(t: TestContext) {
    const root = mkdtempSync(join(tmpdir(), "publish-theme-test-"));
    const online = join(root, "home/public html/wp-content/themes/named-long-ago");
    const server = createServer((_, answer) => {
        const style = readFileSync(join(online, "theme/style.css"), "utf8");
        answer.statusCode = style === "breaks the site" ? 500 : 200;
        answer.end(`<link href="/wp-content/themes/named-long-ago/theme/style.css"> ${style}`);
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
    // ssh -F <settings> wordpress <command>
    program("ssh", `cd "${root}/home"; shift 3; exec sh -c "$*"`);
    program("wp", `case "$*" in *"option get home"*) echo http://127.0.0.1:${(server.address() as AddressInfo).port};; *"option get stylesheet"*) cat "${root}/active-theme";; *) exit 1;; esac`);
    const activate = (theme: string) => write(join(root, "active-theme"), `${theme}\n`);
    activate("named-long-ago/theme");
    program("php", `! grep -q "not PHP" "$2" || { echo "Parse error in $2"; exit 255; }`);
    write(join(online, "theme/style.css"), "old");
    write(join(online, "theme/removed.php"), "<?php");
    write(join(root, "built/theme/style.css"), "new");
    write(join(root, "built/theme/functions.php"), "<?php");
    write(join(root, "built/vendor/autoload.php"), "<?php");
    mkdirSync(join(root, "job"));
    return {
        root, online, activate,
        style: () => readFileSync(join(online, "theme/style.css"), "utf8"),
        build: (file: string, text: string) => write(join(root, "built", file), text),
        publish: (preview = false, repository = "example/site", themeFiles = join(root, "built")) => runInTestBeside(process.execPath, [join(import.meta.dirname, "publish.ts")], {
            env: {
                ...storeOfThisComputer(),
                PATH: `${join(root, "programs")}:${process.env.PATH}`, HOME: root, RUNNER_TEMP: join(root, "job"), PATIENCE: "10", PREVIEW: String(preview),
                GITHUB_REPOSITORY: repository, WEBSITE_ADDRESS: `ssh://site@example.com${root}/home/public%20html`, WEBSITE_HOST_KEY: "ssh-ed25519 AAAA",
                WEBSITE_HOSTING_SSH_KEY: "the-private-key", THEME_FILES: themeFiles, COMMIT: "1111111111111111111111111111111111111111",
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
    assert.equal(readFileSync(join(root, "home/previous-named-long-ago/theme/style.css"), "utf8"), "old");
    assert.equal(readFileSync(join(online, "version"), "utf8"), "1111111111111111111111111111111111111111\n", "the folder online says which commit it is of");
    assert.match(output, /Published: http:\/\/127\.0\.0\.1:\d+ \(1111111111111111111111111111111111111111\)/);
    assert.doesNotMatch(output, /the-private-key/);
    assert.equal((await publish()).status, 0, "it can run again");
});
test("a repository that got another name publishes to the same folder", async (t) => {
    const { style, publish } = await pretendSite(t);
    const { status, output } = await publish(false, "example/renamed");
    assert.equal(status, 0, output);
    assert.equal(style(), "new");
});
test("says in words that the theme folder is not on the server", async (t) => {
    const { root, style, activate, publish } = await pretendSite(t);
    activate("gone/theme");
    const { status, output } = await publish();
    assert.equal(status, 1);
    assert.ok(output.includes(`The theme folder ${root}/home/public html/wp-content/themes/gone is not on the server`), output);
    assert.doesNotMatch(output, /ended with/);
    assert.equal(style(), "old");
});
test("a site whose active theme is not one that a publish wrote is left alone", async (t) => {
    const { root, style, activate, publish } = await pretendSite(t);
    for (const [active, said] of [["twentytwentyfive", "twentytwentyfive"], ["../theme", "\\.\\./theme"], ["./theme", "\\./theme"], ["", "not set"]] as const) {
        activate(active);
        const { status, output } = await publish();
        assert.equal(status, 1);
        assert.match(output, new RegExp(`The active theme of the site is ${said}, and this publish replaces only a theme that lives in <folder>/theme`));
    }
    assert.equal(style(), "old");
    assert.deepEqual(readdirSync(join(root, "home")), ["public html"], "nothing was sent");
});
test("copies with the rsync of the platform, not with the one that the machine has", async (t) => {
    const { root, style, publish } = await pretendSite(t);
    // The first rsync that PATH finds, as the one of a runner is.
    write(join(root, "programs/rsync"), "#!/bin/sh\necho the rsync of the machine\nexit 1\n");
    chmodSync(join(root, "programs/rsync"), 0o755);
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
    assert.equal(existsSync(join(root, "home/next-named-long-ago")), false);
});
test("an empty build is refused", async (t) => {
    const { root, publish } = await pretendSite(t);
    rmSync(join(root, "built/theme/style.css"));
    assert.match((await publish()).output, /The build wrote no theme\/style\.css/);
});

// What main consumes, followed from the event that makes it to the event that reads it: publish/site/publish.test.ts
// says why, and what of GitHub is taken on trust.
test("the theme that the build on main wrote is the theme that the site shows, followed from the push to the publish", async (t) => {
    const { root, online, style, publish } = await pretendSite(t);
    const steps = (file: string, job: string) => (parse(readFileSync(join(import.meta.dirname, "../../.github/workflows", file), "utf8")) as { jobs: Record<string, { steps: { name?: string; uses?: string; with?: Record<string, string>; env?: Record<string, string> }[] }> }).jobs[job]?.steps ?? [];
    const artifactOf = (file: string, job: string, action: string) => steps(file, job).find((step) => step.uses?.startsWith(`actions/${action}@`))?.with ?? {};

    // The push that the merge queue makes on main, in a repository that declares a theme built in a folder of its own.
    const declared = 'version: 1\ndomain: { name: a.example, records: {} }\npublish:\n  wordpress-theme: { built-files: out/for-the-server }\nhosting: { address: "ssh://u@h:22/www", host-key: ssh-ed25519 AAAA }\n';
    const jobs = jobsFor({ name: "push", ref: "refs/heads/main", actor: "trunk-io[bot]", headRef: "", do: "", day: "", old: "", new: "", changed: ["theme/style.css"] }, declared);
    assert.deepEqual([jobs.verify, jobs["publish-wordpress-theme"]], ["build", "true"]);

    // Verify: the build wrote the folder, and the step after it keeps the folders that Read named.
    const project = join(root, "project");
    write(join(project, "out/for-the-server/theme/style.css"), "built on main");
    write(join(project, "out/for-the-server/theme/functions.php"), "<?php // built on main");
    write(join(project, "out/for-the-server/vendor/autoload.php"), "<?php // built on main");
    write(join(project, "theme/style.css"), "the source, not built");
    const kept = join(root, "runner-temp/built");
    keep(JSON.parse(jobs["built-files"]) as Record<string, string>, project, kept);

    // From one job to the other, as the artifact that both name; the job then tells the command where it landed.
    const [uploaded, downloaded] = [artifactOf("verify.yml", "verify", "upload-artifact"), artifactOf("publish.yml", "wordpress-theme", "download-artifact")];
    assert.ok(uploaded.name, "verify.yml uploads no artifact");
    assert.equal(downloaded.name, uploaded.name);
    const workspace = join(root, "workspace");
    cpSync(kept, join(workspace, downloaded.path ?? "nowhere"), { recursive: true });
    const told = steps("publish.yml", "wordpress-theme").find((step) => step.name === "Publish")?.env?.THEME_FILES ?? "";
    assert.ok(told.startsWith("${{ github.workspace }}/"), told);

    const { status, output } = await publish(false, "example/site", told.replace("${{ github.workspace }}", workspace));
    assert.equal(status, 0, output);
    assert.equal(style(), "built on main");
    assert.equal(readFileSync(join(online, "vendor/autoload.php"), "utf8"), "<?php // built on main");
});
