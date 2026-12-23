import { cpSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { Failure } from "../../lib/task.ts";

/** Copies each built folder of the project to out/<name>. A folder that is missing, or outside the project, stops it. */
export function keep(folders: Record<string, string>, project: string, out: string): void {
    const root = realpathSync(project);
    for (const [name, folder] of Object.entries(folders)) {
        if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Failure(`"${name}" is not the name of something that publishes`);
        const from = join(root, folder);
        if (!statSync(from, { throwIfNoEntry: false })?.isDirectory()) throw new Failure(`\`mise run ci\` wrote no folder ${folder}`);
        // A link could point at any file of the machine.
        if (!`${realpathSync(from)}${sep}`.startsWith(`${root}${sep}`)) throw new Failure(`${folder} is outside the project`);
        mkdirSync(out, { recursive: true });
        cpSync(from, join(out, name), { recursive: true, verbatimSymlinks: true });
    }
}
