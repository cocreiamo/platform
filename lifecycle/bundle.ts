// Writes lifecycle/bundled/read.js: read.ts and everything it imports, in one file that Node runs with no package
// installed. Read is the one job that runs for every event of every repository, and all it does is read one small
// file; installing the packages of the whole platform for it cost more than the job. The two packages that it needs,
// one that reads YAML and one that checks it, are inside the file, at the versions of package-lock.json.
//
// The file is written by this command and by no hand: `mise run lifecycle:bundle`, after a change to read.ts or to
// anything that it imports. bundle.test.ts fails when the file is not what this command writes today.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";

const root = join(import.meta.dirname, "..");
export const BUNDLE = "lifecycle/bundled/read.js";

/** The one file, and the packages that are inside it, as their folders under node_modules. */
export async function bundle(): Promise<{ text: string; packages: string[] }> {
    const result = await build({
        absWorkingDir: root,
        entryPoints: ["lifecycle/read.ts"],
        bundle: true,
        platform: "node",
        format: "esm",
        target: "node24",
        write: false,
        metafile: true,
        // The packages are written as CommonJS, and ask Node for its own modules with `require`.
        banner: { js: `// Written by \`mise run lifecycle:bundle\` from lifecycle/read.ts: never edited here.\nimport { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);` },
    });
    const inside = Object.keys(result.metafile.inputs).map((path) => /^node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(path)?.[1]).filter((name) => name !== undefined);
    return { text: result.outputFiles[0]!.text, packages: [...new Set(inside)].sort() };
}

if (import.meta.main) {
    const { text, packages } = await bundle();
    writeFileSync(join(root, BUNDLE), text);
    console.log(`Wrote ${BUNDLE}, with ${packages.join(", ")} inside`);
}
