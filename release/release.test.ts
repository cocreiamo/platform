import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import { messageObject, provenanceLine, releaseFiles } from "./release.ts";

// The names that OpenSSF Scorecard v5.7.0 counts in the Signed-Releases check, from its source:
// probes/releasesAreSigned/impl.go (signatureExtensions) and probes/releasesHaveProvenance/impl.go (provenanceExtensions).
const SIGNATURE = [".asc", ".minisig", ".sig", ".sign", ".sigstore", ".sigstore.json"];
const PROVENANCE = [".intoto.jsonl"];

test("a public release has its archive, its SBOM, a signature and a provenance that Scorecard recognises", () => {
    const files = releaseFiles("cocreiamo/anima", "v0.0.7", true);
    assert.deepEqual(files, {
        archive: "anima-v0.0.7.tar.gz",
        sbom: "anima-v0.0.7.cdx.json",
        signature: "anima-v0.0.7.sigstore.json",
        provenance: "anima-v0.0.7.intoto.jsonl",
    });
    assert.ok(SIGNATURE.some((suffix) => files.signature?.endsWith(suffix)));
    assert.ok(PROVENANCE.some((suffix) => files.provenance?.endsWith(suffix)));
});

test("a private release is not signed: its name would go to the public log of Sigstore", () => {
    assert.deepEqual(releaseFiles("cocreiamo/rogita", "v1.2.0", false), { archive: "rogita-v1.2.0.tar.gz", sbom: "rogita-v1.2.0.cdx.json" });
});

test("a tag that is not a version is refused", () => {
    assert.throws(() => releaseFiles("cocreiamo/anima", "main", true), /v1\.2\.3/);
});

test("the provenance is the signed in-toto envelope of the Sigstore bundle, on one line", () => {
    const envelope = { payloadType: "application/vnd.in-toto+json", payload: "eyJfdHlwZSI6Imh0dHBzOi8vaW4tdG90by5pby9TdGF0ZW1lbnQvdjEifQ==", signatures: [{ sig: "MEUCIQ" }] };
    const bundle = JSON.stringify({ mediaType: "application/vnd.dev.sigstore.bundle.v0.3+json", verificationMaterial: {}, dsseEnvelope: envelope }, null, 2);
    assert.equal(provenanceLine(bundle), `${JSON.stringify(envelope)}\n`);
    assert.throws(() => provenanceLine(JSON.stringify({ messageSignature: {} })), /in-toto/);
});

test("release.yml signs only public, real releases, and a dry run publishes nothing", () => {
    const workflow = parse(readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8"));
    assert.equal(workflow.on.workflow_call.inputs["dry-run"].type, "boolean");
    const steps: { uses?: string; if?: string }[] = workflow.jobs.release.steps;
    const attest = steps.find((step) => step.uses?.startsWith("actions/attest-build-provenance@"));
    assert.ok(attest, "a step attests the provenance");
    assert.match(attest.if ?? "", /!github\.event\.repository\.private/);
    assert.match(attest.if ?? "", /!inputs\.dry-run/);
});

test("a tag with a message gives the release its notes, and a tag that is only a name gives none", () => {
    assert.equal(messageObject({ object: { type: "tag", sha: "the-tag" } }), "the-tag");
    assert.equal(messageObject({ object: { type: "commit", sha: "the-commit" } }), undefined);
    // An answer that is no answer is not "no message".
    assert.throws(() => messageObject({}), /did not say/);
});
