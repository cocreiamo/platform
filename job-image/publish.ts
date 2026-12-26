// Publishes the image of a job that `job-image:build` built on this machine, and tells its digest: the name that a
// job runs it by. publish-job-image.yml calls it, in the one step that holds the token of the job.
//
// It leaves Docker signed in to the registry: the step after it stores the signed provenance beside the image, and
// the machine of the job is thrown away when the job ends.
import { join } from "node:path";
import { hand, required } from "../lib/inputs.ts";
import { run } from "../lib/run.ts";
import { Failure, task } from "../lib/task.ts";
import { IMAGE, lineFor, tagOf } from "./job-image.ts";

const root = join(import.meta.dirname, "..");

await task(() => {
    const { GH_TOKEN, ACTOR } = required(["GH_TOKEN", "ACTOR"]);
    const inputs = tagOf(root);
    const name = `${IMAGE}:${inputs}`;
    run("docker", ["login", IMAGE.split("/")[0]!, "--username", ACTOR, "--password-stdin"], { input: GH_TOKEN });
    run("docker", ["push", name]);
    // What the registry says it holds under the tag, not what this machine thinks it sent.
    const digest = run("docker", ["buildx", "imagetools", "inspect", name, "--format", "{{.Manifest.Digest}}"], { capture: true }).output.trim();
    if (!/^sha256:[a-f0-9]{64}$/.test(digest)) throw new Failure(`The registry gave no digest for ${name}: it answered "${digest}"`);
    // The digest and the files that built it, in one line to copy whole: a release is refused while the line of verify.yml names other files (release/asked.ts).
    console.log(`Published ${name}\nA job runs it as ${IMAGE}@${digest}\nThe line of verify.yml, once prove-job-image.yml has run a job in it:\n      ${lineFor(digest, inputs)}`);
    hand("GITHUB_OUTPUT", { digest });
});
