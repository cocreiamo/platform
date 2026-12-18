// The code of others that a repository copies whole, such as with Copybara: it is theirs, so our checks skip it.
// A `.copied` file lists it, one pattern a line, like a .gitignore: relative to the folder of the file, `*` within
// a name, `**` across folders, a final `/` for a folder, `#` for a comment. A copied repository brings its own.
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { run } from "./run.ts";

/** The patterns as regular expressions on paths from the root, readable by JavaScript and by gitleaks (RE2). */
export function copiedPatterns(text: string, folder = "."): string[] {
    const prefix = folder === "." ? "" : `${escape(folder)}/`;
    return text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "" && !line.startsWith("#"))
        .map((line) => {
            const pattern = line.replace(/^\//, "");
            const body = pattern
                .split(/(\*\*\/|\*\*|\*|\?)/)
                .map((part) => ({ "**/": "(?:.*/)?", "**": ".*", "*": "[^/]*", "?": "[^/]" })[part] ?? escape(part))
                .join("");
            return `^${prefix}${body}${pattern.endsWith("/") ? "" : "(?:/|$)"}`;
        });
}

/** The patterns of every `.copied` file that git tracks in this repository. */
export function copied(): string[] {
    const files = run("git", ["ls-files", "-z", "--", ".copied", "**/.copied"], { capture: true }).output.split("\0").filter(Boolean);
    return files.flatMap((file) => copiedPatterns(readFileSync(file, "utf8"), dirname(file)));
}

function escape(text: string): string {
    return text.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}
