import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { parse } from "yaml";
import { withTheCredentialOfTheJob } from "./state-bucket.ts";
import { moveState } from "./state.ts";
import { startInTest } from "../lib/run-in-test.ts";
import { until } from "../lib/until.ts";

const STATE = '{"version":4,"serial":7}';

/** The bucket resources-state on this machine, served as S3 by rclone, with the credential that the broker would give. */
async function servedBucket(t: TestContext, objects: Record<string, string>) {
    const folder = mkdtempSync(join(tmpdir(), "state-bucket-"));
    const root = join(folder, "served");
    for (const [key, content] of Object.entries(objects)) {
        mkdirSync(join(root, "resources-state", key, ".."), { recursive: true });
        writeFileSync(join(root, "resources-state", key), content);
    }
    mkdirSync(join(root, "resources-state"), { recursive: true });
    // rclone takes a free port itself (port 0) and keeps it: a port that the test found free and gave back could be
    // taken by another test file before rclone asked for it. It writes the address it serves at in its log, once it
    // listens there; a server that never says so fails the test here, with what it wrote instead.
    const log = join(folder, "rclone.log");
    const server = startInTest("rclone", ["serve", "s3", "--addr", "127.0.0.1:0", "--auth-key", "the-key,the-secret", "--log-file", log, root], { env: { ...process.env, RCLONE_CONFIG: "/dev/null" } });
    t.after(() => {
        server.kill();
        rmSync(folder, { recursive: true, force: true });
    });
    const written = () => (existsSync(log) ? readFileSync(log, "utf8") : "");
    const endpoint = await until("rclone serves the bucket and says at which address", () => {
        if (server.exitCode !== null) throw new Error(`rclone ended with ${server.exitCode} before it served the bucket. It wrote: ${written() || "nothing"}`);
        return /Starting s3 server on \[(http:\/\/127\.0\.0\.1:\d+)\/\]/.exec(written())?.[1];
    }, { seconds: 30, instead: () => `rclone wrote: ${written() || "nothing"}` });
    const credential = {
        CLOUDFLARE_R2_ACCESS_KEY_ID: "the-key",
        CLOUDFLARE_R2_SECRET_ACCESS_KEY: "the-secret",
        CLOUDFLARE_R2_SESSION_TOKEN: "the-session",
        CLOUDFLARE_R2_ENDPOINT: endpoint,
    };
    const work = join(folder, "work");
    mkdirSync(work);
    const stored = (key: string) => (existsSync(join(root, "resources-state", key)) ? readFileSync(join(root, "resources-state", key), "utf8") : undefined);
    return { credential, work, stored };
}

test("a job moves a state with the credential that the broker gives it, and touches no other", async (t) => {
    const { credential, work, stored } = await servedBucket(t, { "42/telemetry.tfstate": STATE, "42/domain.tfstate": "other", "7/telemetry.tfstate": "of another repository" });
    const said = moveState(withTheCredentialOfTheJob(credential, work), "42", "telemetry", "vitals");
    assert.match(said, /Moved 42\/telemetry\.tfstate to 42\/vitals\.tfstate/);
    assert.deepEqual([stored("42/vitals.tfstate"), stored("42/telemetry.tfstate"), stored("42/domain.tfstate"), stored("7/telemetry.tfstate")], [STATE, undefined, "other", "of another repository"]);
});

test("in the bucket of the job, what is not there reads as nothing, and what is empty as empty", async (t) => {
    const { credential, work } = await servedBucket(t, { "42/empty.tfstate": "", "42/domain.tfstate": STATE });
    const storage = withTheCredentialOfTheJob(credential, work);
    assert.equal(storage.read("42/vitals.tfstate"), undefined);
    assert.equal(storage.read("42/empty.tfstate")?.length, 0);
    assert.equal(Buffer.from(storage.read("42/domain.tfstate")!).toString(), STATE);
    // Read after something else was: nothing of the other reading is left to be taken for this one.
    assert.equal(storage.read("42/vitals.tfstate"), undefined);
});

test("a credential that the bucket refuses is a failure, never a state that is not there", async (t) => {
    const { credential, work, stored } = await servedBucket(t, { "42/telemetry.tfstate": STATE });
    const refused = withTheCredentialOfTheJob({ ...credential, CLOUDFLARE_R2_SECRET_ACCESS_KEY: "another" }, work);
    assert.throws(() => refused.read("42/telemetry.tfstate"), /rclone/);
    assert.throws(() => moveState(refused, "42", "telemetry", "vitals"), /rclone/);
    assert.equal(stored("42/telemetry.tfstate"), STATE);
});

test("a job with no credential for the bucket is told all that is missing", () => {
    assert.throws(() => withTheCredentialOfTheJob({ CLOUDFLARE_R2_ACCESS_KEY_ID: "the-key" }, tmpdir()), /CLOUDFLARE_R2_SECRET_ACCESS_KEY, CLOUDFLARE_R2_SESSION_TOKEN, CLOUDFLARE_R2_ENDPOINT/);
});

interface Job { if?: string; permissions: Record<string, string>; concurrency: { group: string }; steps: { uses?: string; with?: Record<string, string>; run?: string; env?: Record<string, string> }[] }
const provide = parse(readFileSync(".github/workflows/provide.yml", "utf8")) as { jobs: Record<string, Job> };

test("the job that moves a state holds the credential of the state alone, and no code or file of the project", () => {
    const job = provide.jobs["move-state"]!;
    assert.deepEqual(job.permissions, { "id-token": "write" });
    const broker = job.steps.filter((step) => step.uses?.startsWith("cf-contrib/cloudflare-sts@"));
    assert.deepEqual(broker.map((step) => step.with?.scopes), ["project:state-write"]);
    // The platform is the only checkout: the repository whose state moves is named by its number, which GitHub gives.
    assert.deepEqual(job.steps.filter((step) => step.uses?.startsWith("actions/checkout@")).map((step) => step.with?.repository), ["${{ job.workflow_repository }}"]);
    const move = job.steps.at(-1)!;
    assert.equal(move.env?.REPOSITORY, "${{ github.repository_id }}");
    assert.equal(move.run, 'mise run provide:move-state "$REPOSITORY" "$OLD" "$NEW"');
});

test("a state is not moved while it is planned or applied: the two jobs wait for each other, and only one runs", () => {
    assert.equal(provide.jobs["move-state"]!.concurrency.group, provide.jobs.provide!.concurrency.group);
    assert.equal(provide.jobs["move-state"]!.if, "inputs.move-state-old != ''");
    assert.equal(provide.jobs.provide!.if, "inputs.provide && inputs.move-state-old == ''");
});
