// Copybara (https://github.com/google/copybara) copies the code of another repository into ours, at the version that
// copy.bara.sky pins. It has no installer: its release is fetched once, checked by its sha256, and kept.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Failure } from "./task.ts";

const VERSION = "v20261214";
const SHA256 = "422baf6aa14bfe1196e3ba6d66a01c9a0f4f9e9a7a2fd6b2027f46cee9e10b9a";

/** The path of the release, fetched the first time. */
export async function copybaraJar(cache = process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache")): Promise<string> {
    const jar = join(cache, "copybara", `copybara-${VERSION}.jar`);
    if (existsSync(jar)) return jar;
    const answer = await fetch(`https://github.com/google/copybara/releases/download/${VERSION}/copybara_deploy.jar`);
    if (!answer.ok) throw new Failure(`Cannot fetch Copybara ${VERSION}: ${answer.status}`);
    const bytes = Buffer.from(await answer.arrayBuffer());
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (sha256 !== SHA256) throw new Failure(`Copybara ${VERSION} is not the release we checked: its sha256 is ${sha256}`);
    mkdirSync(dirname(jar), { recursive: true });
    writeFileSync(`${jar}.part`, bytes);
    renameSync(`${jar}.part`, jar);
    return jar;
}
