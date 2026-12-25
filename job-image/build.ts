// Builds the image of a job on this machine, from the Dockerfile beside this file, and tells its tag, its size and
// how long the build took. Nothing is published. It needs Docker, and the network for what the Dockerfile downloads.
import { join } from "node:path";
import { run } from "../lib/run.ts";
import { task } from "../lib/task.ts";
import { IMAGE, tagOf } from "./job-image.ts";

const root = join(import.meta.dirname, "..");

await task(() => {
    const name = `${IMAGE}:${tagOf(root)}`;
    // The commit that the image was built from, where a job knows it: anybody who has the image can then find its Dockerfile.
    const revision = process.env.COMMIT ? ["--label", `org.opencontainers.image.revision=${process.env.COMMIT}`] : [];
    const started = Date.now();
    // --provenance=false: the image is one manifest, whichever builder builds it. Its provenance is the attestation
    // that publish-job-image.yml signs, not a file that the builder adds.
    run("docker", ["build", "--provenance=false", "--file", "job-image/Dockerfile", "--tag", name, ...revision, "."], { cwd: root });
    const bytes = Number(run("docker", ["image", "inspect", "--format", "{{.Size}}", name], { capture: true }).output.trim());
    console.log(`Built ${name}: ${Math.round(bytes / 1e6)} MB on this machine, in ${Math.round((Date.now() - started) / 1000)} s.`);
});
