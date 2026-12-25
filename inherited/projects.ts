// A repository holds one project at its root, or several, each in a folder of the root: `www/`, `site/`. The commands
// that every project inherits look in both places, so a repository says nowhere which folders are projects: a folder
// is one for a command when it holds the file that the command reads.
import { run } from "../lib/run.ts";

/** The folders that hold this file and that git tracks: the root as ".", and the folders of the root. Sorted. */
export function foldersWith(file: string, cwd?: string): string[] {
    const tracked = run("git", ["ls-files", "-z", "--", file, `:(glob)*/${file}`], { capture: true, cwd }).output.split("\0").filter(Boolean);
    return tracked.map((path) => (path === file ? "." : path.slice(0, -file.length - 1))).sort();
}
