// What a release of a project holds. The names of the signature and of the provenance are those that OpenSSF Scorecard
// counts in its Signed-Releases check (v5.7.0: probes/releasesAreSigned/impl.go, probes/releasesHaveProvenance/impl.go).
import { Failure } from "../lib/task.ts";

export interface ReleaseFiles {
    /** The source at the tag, as `git archive` writes it. */
    archive: string;
    /** What it is made of, in CycloneDX. */
    sbom: string;
    /** The Sigstore bundle of the provenance attestation: certificate, signature and its entry in the log. */
    signature?: string;
    /** The same signed in-toto envelope alone, one JSON a line, as SLSA tools read it. */
    provenance?: string;
}

/** The files of the release of this tag. A private repository gets no signature, since it would make its name public. */
export function releaseFiles(repository: string, tag: string, signed: boolean): ReleaseFiles {
    if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(tag)) throw new Failure(`'${tag}' is not a version tag such as v1.2.3`);
    const name = `${repository.split("/").pop()}-${tag}`;
    const files: ReleaseFiles = { archive: `${name}.tar.gz`, sbom: `${name}.cdx.json` };
    return signed ? { ...files, signature: `${name}.sigstore.json`, provenance: `${name}.intoto.jsonl` } : files;
}

/** The DSSE envelope of a Sigstore bundle, which holds the signed in-toto statement, as one line. */
export function provenanceLine(bundle: string): string {
    const envelope = (JSON.parse(bundle) as { dsseEnvelope?: unknown }).dsseEnvelope;
    if (!envelope) throw new Failure("The attestation bundle holds no in-toto envelope");
    return `${JSON.stringify(envelope)}\n`;
}

/**
 * The object of a tag that carries a message, from `GET git/ref/tags/<tag>`; nothing for a tag that is only a name.
 * platform-release.yml writes the notes of a release as the message of its tag.
 */
export function messageObject(ref: { object?: { type?: string; sha?: string } }): string | undefined {
    if (ref.object?.sha === undefined) throw new Failure("GitHub did not say what the tag names");
    return ref.object.type === "tag" ? ref.object.sha : undefined;
}
