// The whole command, with a fake wrangler and a fake address. The fake wrangler puts the built files where the
// address serves them, as `wrangler deploy` does with the assets of a Worker; told to, it deploys to nowhere, which
// is a Worker that the domain does not point to.
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { parse } from "yaml";
import { runInTestBeside } from "../../lib/run-in-test.ts";
import { jobsFor } from "../../lifecycle/lifecycle.ts";
import { keep } from "../../verify/built-files/built-files.ts";

const NEW = "1111111111111111111111111111111111111111";
const OLD = "0000000000000000000000000000000000000000";
const write = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
};

async function pretendSite(t: TestContext) {
    const root = mkdtempSync(join(tmpdir(), "publish-site-test-"));
    const online = join(root, "online");
    const server = createServer((request, answer) => {
        const file = join(online, new URL(request.url!, "http://site").pathname);
        answer.statusCode = existsSync(file) ? 200 : 404;
        answer.end(existsSync(file) ? readFileSync(file) : "Not found");
    }).listen(0, "127.0.0.1");
    await new Promise((ready) => server.once("listening", ready));
    t.after(() => {
        server.close();
        rmSync(root, { recursive: true, force: true });
    });
    // wrangler deploy --config publish/site/wrangler.jsonc --name <worker> --message <commit>
    write(join(root, "job/node_modules/.bin/wrangler"), `#!/bin/sh\necho "$*" > "${root}/wrangler-was-told"\ntest "$5" = another-worker || { rm -rf "${online}"; cp -R publish/site/built/site "${online}"; }\n`);
    chmodSync(join(root, "job/node_modules/.bin/wrangler"), 0o755);
    // The command reads its own files by their place: a copy of them in the folder of the job, as the checkout gives.
    for (const each of ["publish", "lib"]) cpSync(join(import.meta.dirname, "../..", each), join(root, "job", each), { recursive: true });
    rmSync(join(root, "job/publish/site/built"), { recursive: true, force: true });
    write(join(root, "job/publish/site/built/site/index.html"), "<h1>new</h1>");
    write(join(online, "index.html"), "<h1>old</h1>");
    write(join(online, ".well-known/version"), `${OLD}\n`);
    return {
        root, online,
        build: (file: string, text: string) => write(join(root, "job/publish/site/built/site", file), text),
        publish: (worker = "a-www") => runInTestBeside(process.execPath, ["publish/site/publish.ts"], {
            cwd: join(root, "job"),
            env: { PATH: process.env.PATH, SITE: worker, COMMIT: NEW, ADDRESS: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, PATIENCE: "5" },
        }),
    };
}

test("publishes the site with its commit, and ends well when the address serves that commit", async (t) => {
    const { root, online, publish } = await pretendSite(t);
    const { status, output } = await publish();
    assert.equal(status, 0, output);
    assert.equal(readFileSync(join(root, "wrangler-was-told"), "utf8"), `deploy --config publish/site/wrangler.jsonc --name a-www --message ${NEW}\n`);
    assert.equal(readFileSync(join(online, "index.html"), "utf8"), "<h1>new</h1>");
    assert.equal(readFileSync(join(online, ".well-known/version"), "utf8"), `${NEW}\n`);
    assert.match(output, new RegExp(`serves ${NEW}`));
});

test("fails when the publish went well and the address still serves the commit before", async (t) => {
    const { publish } = await pretendSite(t);
    const { status, output } = await publish("another-worker");
    assert.equal(status, 1);
    assert.match(output, new RegExp(`The Worker was published with ${NEW}, but http://127\\.0\\.0\\.1:\\d+ does not serve it: it serves the commit ${OLD}`));
    assert.match(output, /Going back after a wrong publish/);
});

test("a build that wrote the file of the commit itself is refused before anything is published", async (t) => {
    const { root, build, publish } = await pretendSite(t);
    build(".well-known/version", "1.2.3");
    const { status, output } = await publish();
    assert.equal(status, 1);
    assert.match(output, /The build wrote \.well-known\/version/);
    assert.equal(existsSync(join(root, "wrangler-was-told")), false);
});

// The built files are made by one job and read by another, after the merge: what main consumes. On 2026-12-25 the
// plan of the resources, made the same way, was not where main looked, and every test passed: each read one end.
// This follows a site from the push on main to the address, through the code of each step. Two things on the way
// are GitHub's and are not run here: that a job gets the outputs of the job before, and that an artifact uploaded
// in one job is the one downloaded in the next. The two names that must agree for that are compared as data.
test("the site that the build on main wrote is the site that the address serves, followed from the push to the publish", async (t) => {
    const { root, online, publish } = await pretendSite(t);
    const steps = (file: string, job: string) => (parse(readFileSync(join(import.meta.dirname, "../../.github/workflows", file), "utf8")) as { jobs: Record<string, { steps: { name?: string; uses?: string; with?: Record<string, string>; env?: Record<string, string> }[] }> }).jobs[job]?.steps ?? [];
    const artifactOf = (file: string, job: string, action: string) => steps(file, job).find((step) => step.uses?.startsWith(`actions/${action}@`))?.with ?? {};

    // The push that the merge queue makes on main, in a repository that declares a site built in a folder of its own.
    const declared = "version: 1\ndomain: { name: a.example, records: {} }\npublish:\n  site: { built-files: www/_site, worker: the-worker-of-the-site }\n";
    const jobs = jobsFor({ name: "push", ref: "refs/heads/main", actor: "trunk-io[bot]", headRef: "", do: "", day: "", old: "", new: "", changed: ["www/index.md"] }, declared);
    assert.equal(jobs.verify, "build", "main builds what a later job publishes");

    // Verify: the build wrote the folder, and the step after it keeps the folders that Read named.
    const project = join(root, "project");
    write(join(project, "www/_site/index.html"), "<h1>built on main</h1>");
    write(join(project, "www/_site/_headers"), "/*\n  X-Frame-Options: DENY\n");
    write(join(project, "www/_site/.hidden/kept"), "kept");
    write(join(project, "www/drafts/secret.html"), "not built");
    const kept = join(root, "runner-temp/built");
    keep(JSON.parse(jobs["built-files"]) as Record<string, string>, project, kept);

    // From one job to the other, as the artifact that both name.
    const [uploaded, downloaded] = [artifactOf("verify.yml", "verify", "upload-artifact"), artifactOf("publish.yml", "site", "download-artifact")];
    assert.ok(uploaded.name, "verify.yml uploads no artifact");
    assert.equal(downloaded.name, uploaded.name);
    rmSync(join(root, "job/publish/site/built"), { recursive: true });
    cpSync(kept, join(root, "job", downloaded.path ?? "nowhere"), { recursive: true });

    // Publish: started for the Worker that the declaration names, it reads the folder where the artifact landed.
    const { status, output } = await publish(jobs["publish-site"]);
    assert.equal(status, 0, output);
    assert.equal(readFileSync(join(root, "wrangler-was-told"), "utf8"), `deploy --config publish/site/wrangler.jsonc --name the-worker-of-the-site --message ${NEW}\n`);
    assert.equal(readFileSync(join(online, "index.html"), "utf8"), "<h1>built on main</h1>");
    assert.equal(readFileSync(join(online, "_headers"), "utf8"), "/*\n  X-Frame-Options: DENY\n");
    assert.equal(readFileSync(join(online, ".hidden/kept"), "utf8"), "kept");
    assert.equal(existsSync(join(online, "secret.html")) || existsSync(join(online, "drafts")), false, "only the built folder is published");
    assert.equal(readFileSync(join(online, ".well-known/version"), "utf8"), `${NEW}\n`);
});
