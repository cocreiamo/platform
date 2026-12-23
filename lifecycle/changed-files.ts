import { run } from "../lib/run.ts";

/**
 * The files that the last commit changed against its first parent: for a pull request, the merge against the branch it
 * goes into. It compares the two trees and reads no file: the clone of lifecycle.yml holds no content, and looking for
 * renames would ask GitHub for it, with a credential that the job does not keep.
 */
export function changedFiles(clone: string): string[] {
    return run("git", ["diff-tree", "--no-commit-id", "--name-only", "-r", "--no-renames", "HEAD^1", "HEAD"], { cwd: clone, capture: true }).output.split("\n").filter(Boolean);
}
