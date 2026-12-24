#!/usr/bin/env node
//MISE description="Copy a folder of packages for publishing, each package that git fetched as its authors export it: mise run export-packages <from> <to>"
//MISE dir="{{cwd}}"
// For the `vendor` of Composer, in the build of a project: `mise run export-packages vendor built/vendor`.
import { exportPackages } from "../export-packages.ts";
import { Failure, task } from "../../lib/task.ts";

await task(() => {
    const [from, to, ...more] = process.argv.slice(2);
    if (!from || !to || more.length > 0) throw new Failure("Name the folder and where to write it: mise run export-packages <from> <to>");
    const packages = exportPackages(from, to);
    console.log(`${to}: ${packages.length} ${packages.length === 1 ? "package" : "packages"} as git exports ${packages.length === 1 ? "it" : "them"}${packages.length > 0 ? ` (${packages.join(", ")})` : ""}`);
});
