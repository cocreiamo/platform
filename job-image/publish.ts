// Publishes the image of a job that `job-image:build` built on this machine, and tells its digest: the name that a
// job runs it by. publish-job-image.yml calls it, in the one step that holds the token of the job.
//
// It leaves Docker signed in to the registry: the step after it stores the signed provenance beside the image, and
// the machine of the job is thrown away when the job ends.
import { join } from "node:path";
import { hand, required } from "../lib/inputs.ts";
import { run } from "../lib/run.ts";
import { task } from "../lib/task.ts";
import { digestOf, IMAGE, lineFor, tagOf } from "./job-image.ts";

const root = join(import.meta.dirname, "..");

await task(async () => {
    const { GH_TOKEN, ACTOR } = required(["GH_TOKEN", "ACTOR"]);
    const inputs = tagOf(root);
    const name = `${IMAGE}:${inputs}`;
    run("docker", ["login", IMAGE.split("/")[0]!, "--username", ACTOR, "--password-stdin"], { input: GH_TOKEN });
    run("docker", ["push", name]);
    // What the registry says it holds under the tag, not what this machine thinks it sent. An error is an answer to ask again.
    const digest = await digestOf(name, () => run("docker", ["buildx", "imagetools", "inspect", name, "--format", "{{.Manifest.Digest}}"], { capture: true, accept: [0, 1] }).output);
    // The job after this one proves the image, and is named after the digest and the files: `mise run job-image:renew` reads that name.
    console.log(`Published ${name}\nA job runs it as ${IMAGE}@${digest}\nThe line of verify.yml, which \`mise run job-image:renew\` writes once the job \`prove\` of this run has ended green:\n      ${lineFor(digest, inputs)}`);
    hand("GITHUB_OUTPUT", { digest, inputs });
});
