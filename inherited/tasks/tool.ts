#!/usr/bin/env node
//MISE description="Print the path of a program that another repository of commands locks: mise run tool <folder> <program> [<tool>]"
//MISE quiet=true
// For a repository that offers commands to others as the platform does (README, "A repository that offers commands
// to others"). Its commands cannot import lib/tool.ts, so they ask here: `folder` is where mise fetched that
// repository, `program` is what to run, and `tool` is what brings it, as the mise.toml there names it, when the two
// differ. Only the path is written to the output.
import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { Failure, task } from "../../lib/task.ts";
import { tool } from "../../lib/tool.ts";

await task(() => {
    const [folder, program, from, ...rest] = process.argv.slice(2);
    const usage = "mise run tool <folder> <program> [<tool>]";
    if (!folder || !program || rest.length > 0) throw new Failure(`Name the folder of the repository that locks the tool, and the program: ${usage}`);
    if (!isAbsolute(folder)) throw new Failure(`${folder} is not a whole path, from the root: ${usage}`);
    const missing = ["mise.toml", "mise.lock"].filter((file) => !existsSync(join(folder, file)));
    if (missing.length > 0) throw new Failure(`${folder} has no ${missing.join(" and no ")}: a repository that offers commands names its tools in mise.toml and commits the mise.lock that \`mise lock\` writes`);
    console.log(tool(program, from || program, folder));
});
