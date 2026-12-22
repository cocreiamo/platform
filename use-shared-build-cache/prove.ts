import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { required } from "../lib/inputs.ts";
import { run } from "../lib/run.ts";
import { Failure, task } from "../lib/task.ts";

await task(async () => {
    const { PERMISSION, GITHUB_SHA, BUILD_CACHE_BUCKET, BUILD_CACHE_PREFIX } = required(["PERMISSION", "GITHUB_SHA", "BUILD_CACHE_BUCKET", "BUILD_CACHE_PREFIX"]);
    const bucket = `s3://${BUILD_CACHE_BUCKET}/`;
    const ours = `${bucket}${BUILD_CACHE_PREFIX}`;
    const folder = mkdtempSync(join(tmpdir(), "probe-"));
    const probe = join(folder, "probe");
    writeFileSync(probe, GITHUB_SHA);
    const aws = (...args: string[]) => run("aws", ["s3", ...args], { capture: true, accept: [0, 1, 2, 254, 255] });

    const wrote = aws("cp", probe, `${ours}ci/probe`).status === 0;
    if (wrote !== (PERMISSION === "write")) throw new Failure(`The job may ${PERMISSION}, but writing ${wrote ? "worked" : "failed"}`);
    if (wrote && aws("cp", `${ours}ci/probe`, "-").output !== GITHUB_SHA) throw new Failure("The cache did not give back what was written");
    if (aws("cp", probe, `${bucket}1/ci/probe`).status === 0) throw new Failure("The job could write in the space of another repository");
    if (aws("ls", bucket).status === 0) throw new Failure("The job could list the whole bucket");

    // Bazel: what it builds must reach the bucket, not only the proxy of this job.
    const project = { cwd: "use-shared-build-cache/bazel-project" };
    // A download with no way around the cache: no repository cache of this machine, no fallback to the internet.
    run("bazelisk", ["build", "--repository_cache=", "--noexperimental_remote_downloader_local_fallback", "//:downloaded"], project);
    run("bazelisk", ["build", `--action_env=PROBE=${GITHUB_SHA}`, "//:probe"], project);
    if (!wrote) return;
    for (let attempt = 0; attempt < 15; attempt++) {
        if (aws("ls", "--recursive", `${ours}bazel/`).output.includes("/ac")) return console.log("Bazel saved its work in the shared cache");
        await wait(2000);
    }
    throw new Failure("Nothing that Bazel built reached the shared cache");
});
