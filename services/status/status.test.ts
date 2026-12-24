import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { BUILT, ENTRY, INSTALLED, UPSTREAM } from "./built.ts";
import { sitesOf } from "./sites.ts";

const FOLDER = "services/status";

/** A wrangler config, without its comments: each is a line of its own. */
function config(worker: keyof typeof ENTRY): Record<string, any> {
    return JSON.parse(readFileSync(`${FOLDER}/${worker}.wrangler.jsonc`, "utf8").replace(/^\s*\/\/.*$/gm, ""));
}

interface Step { uses?: string; with?: Record<string, string>; run?: string }
const jobs = (parse(readFileSync(".github/workflows/publish-status.yml", "utf8")) as { jobs: Record<string, { needs?: string; permissions: object; steps: Step[] }> }).jobs;
const stepOf = (job: string, action: string): Step => {
    const found = jobs[job]!.steps.filter((step) => step.uses?.startsWith(`${action}@`));
    assert.equal(found.length, 1, `the job ${job} uses ${action} once`);
    return found[0]!;
};

test("a status.yaml gives each site its check, named after its host", () => {
    assert.deepEqual(sitesOf("# ours\nrossi-www: https://rossi.example/\nrossi-shop: https://shop.rossi.example/it/\n"), [
        { id: "rossi-www", name: "rossi.example", url: "https://rossi.example/" },
        { id: "rossi-shop", name: "shop.rossi.example", url: "https://shop.rossi.example/it/" },
    ]);
});

test("a list that is empty, broken or not a list of sites stops the build, so that it never empties the page", () => {
    for (const text of ["", "# nothing\n", "[]", "- https://rossi.example/", "rossi-www: [", "just a text"]) assert.throws(() => sitesOf(text), /status.yaml is not right/, text);
    assert.throws(() => sitesOf("rossi-www: https://rossi.example/\nrossi-www: https://rossi.example/2\n"), /status.yaml is not right/);
});

test("every wrong line is named: a name that is not one, an address that is not https or holds a password", () => {
    assert.throws(() => sitesOf("Rossi WWW: https://rossi.example/"), /"Rossi WWW" is not the name of a check/);
    for (const address of ["http://rossi.example/", "rossi.example", "https://user:password@rossi.example/", "42", "{ url: https://rossi.example/ }"]) {
        assert.throws(() => sitesOf(`rossi-www: ${address}`), /rossi-www: .* is not an https address/, address);
    }
    assert.throws(() => sitesOf("a: ftp://a.example\nb: nothing\n"), /a: .*\n.*b: /);
});

test("the example that the build of this repository uses is a right status.yaml", () => {
    assert.equal(sitesOf(readFileSync(`${FOLDER}/sites.example.yaml`, "utf8")).length, 1);
});

test("the job that builds keeps the folder that the job that publishes puts back in its place", () => {
    const upload = stepOf("build", "actions/upload-artifact").with!;
    const download = stepOf("publish", "actions/download-artifact").with!;
    assert.equal(upload.path, BUILT);
    assert.equal(download.path, BUILT);
    assert.equal(download.name, upload.name);
    assert.equal(jobs.publish!.needs, "build");
    // The built files of a project are the artifact 'built' of verify.yml: a run that held both would mix them.
    assert.notEqual(upload.name, "built");
});

test("the job that builds holds no credential, and the one that holds it builds nothing", () => {
    assert.deepEqual(jobs.build!.permissions, { contents: "read" });
    assert.deepEqual(jobs.publish!.permissions, { "id-token": "write" });
    assert.ok(jobs.build!.steps.some((step) => step.run === "mise run services:status:build"));
    assert.ok(!jobs.publish!.steps.some((step) => step.run?.includes("build")));
    assert.ok(!jobs.build!.steps.some((step) => step.uses?.startsWith("cf-contrib/cloudflare-sts@")));
});

test("each Worker starts from the file that the build writes for it", () => {
    for (const worker of ["checker", "page"] as const) assert.equal(join(FOLDER, config(worker).main), join(BUILT, ENTRY[worker]));
    const page = config("page");
    // The public files are the folder of the page; its server code is the folder of its entry.
    assert.equal(join(FOLDER, page.assets.directory), join(BUILT, "page"));
    assert.equal(join(FOLDER, page.base_dir, "index.js"), join(BUILT, ENTRY.page));
});

test("the Workers and their database keep the names that Cloudflare and the broker know them by", () => {
    assert.equal(config("page").name, "cocreiamo-status");
    assert.equal(config("checker").name, "status-page-checker");
    for (const worker of ["checker", "page"] as const) assert.deepEqual(config(worker).d1_databases, [{ binding: "UPTIMEFLARE_D1", database_name: "status-page" }]);
});

test("the copy of UptimeFlare is where the build reads it, and our checks know that it is theirs", () => {
    assert.match(readFileSync("copy.bara.sky", "utf8"), new RegExp(`^copy\\("uptimeflare", "[^"]+", "[0-9a-f]{40}", "${UPSTREAM}"\\)$`, "m"));
    assert.ok(readFileSync(".copied", "utf8").split("\n").includes(`${UPSTREAM}/`));
    assert.match(readFileSync("REUSE.toml", "utf8"), new RegExp(`path = "${UPSTREAM}/\\*\\*"\\n(.+\\n)*SPDX-License-Identifier = "Apache-2.0"`));
    assert.ok(readFileSync(`${UPSTREAM}/LICENSE`, "utf8").includes("Apache License"));
});

test("the copy holds the packages that the build installs and no others", () => {
    // GitHub reports the weaknesses of every lock file here. One that the build never installs raised 11 alerts about
    // code that never ran for us (2026-12-24): copy.bara.sky now leaves such a folder out.
    const packages = readdirSync(UPSTREAM, { recursive: true, encoding: "utf8" }).filter((file) => /(^|\/)(package(-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(file));
    assert.deepEqual(packages.toSorted(), INSTALLED.flatMap((folder) => [join(folder, "package-lock.json"), join(folder, "package.json")]).toSorted());
    assert.deepEqual([...new Set(packages.map((file) => dirname(file)))].toSorted(), INSTALLED.map((folder) => folder || ".").toSorted());
});

test("the checker reads the address of its alerts from the Secrets Store, under the name its configuration uses", async () => {
    const { ALERT, checkerSettings } = await import("./checker.ts");
    const settings = checkerSettings(readFileSync(`${FOLDER}/checker.wrangler.jsonc`, "utf8"), "0123456789abcdef0123456789abcdef");
    assert.deepEqual(settings.secrets_store_secrets, [{ binding: "ALERT_ADDRESS", store_id: "0123456789abcdef0123456789abcdef", secret_name: "status-page-checker-alert-webhook" }]);
    // Nothing else of the settings changes.
    assert.deepEqual({ ...settings, secrets_store_secrets: undefined }, { ...config("checker"), secrets_store_secrets: undefined });
    assert.match(readFileSync(`${FOLDER}/uptime.config.ts`, "utf8"), new RegExp(`env\\.${ALERT.binding}\\?\\.get\\(\\)`));
    // The store is of the account: no file of this repository names it.
    assert.equal("secrets_store_secrets" in config("checker"), false);
});
