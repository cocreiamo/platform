// The boundaries between the top-level folders, read from the imports. A folder is a whole context for whoever works
// in it, so it imports its own files, lib/ and inherited/, and nothing else: a link to another folder is written in
// links.ts with its reason. lib/ is what two folders share, so a module there that one folder uses goes home.
// And a function name declared in two files is counted, because two agents at once write the same helper twice:
// links.ts holds the count of today as a ceiling. It reads lines, not programs: a name is a top-level declaration.
import { posix } from "node:path";

/** A TypeScript file of the repository: its path from the root, and its text. */
export interface Source { path: string; text: string }

/** A link from one top-level folder to another, as `"release -> migrate"`, with why the first needs the second. */
export type Links = Record<string, string>;

/** The folders that every folder may import. */
const SHARED = ["lib", "inherited"];

const isTest = (path: string) => path.endsWith(".test.ts");
const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.indexOf("/")) : "");

/**
 * The files of the repository that a file imports by a relative path, each with the line that names it. An import
 * is a statement that starts a line, or `import("…")` on a line with no text in quotes before it: so the words of a
 * message, and the files that a test writes as text, import nothing.
 */
function imported({ path, text }: Source): { target: string; line: number }[] {
    const found: { target: string; line: number }[] = [];
    const ways = [/^[ \t]*(?:import|export)\b[^;'"`]*?\bfrom\s*["'](\.[^"']*)["']/gm, /^[ \t]*import\s*["'](\.[^"']*)["']/gm, /^[^'"`\n]*\bimport\s*\(\s*["'](\.[^"']*)["']\s*\)/gm];
    for (const way of ways) {
        for (const match of text.matchAll(way)) {
            if (/^\s*(\/\/|\/?\*)/.test(match[0])) continue;
            const line = text.slice(0, match.index + match[0].length).split("\n").length;
            found.push({ target: posix.normalize(posix.join(posix.dirname(path), match[1]!)), line });
        }
    }
    return found.sort((a, b) => a.line - b.line);
}

/**
 * Says where a folder imports another folder that is neither lib/ nor inherited/ and the link is not among `links`,
 * one line for each import; and which of `links` has no reason, or is used by no import any more.
 */
export function crossings(sources: Source[], links: Links): string[] {
    const losses: string[] = [];
    const used = new Set<string>();
    for (const source of [...sources].sort((a, b) => a.path.localeCompare(b.path))) {
        const from = folderOf(source.path);
        for (const { target, line } of imported(source)) {
            const to = folderOf(target);
            if (from === "" || to === "" || to === from || SHARED.includes(to)) continue;
            const link = `${from} -> ${to}`;
            if (link in links) used.add(link);
            else losses.push(`${source.path}:${line}: ${from}/ imports ${target}. A folder imports only lib/ and inherited/: move what the two share to lib/, or write \`"${link}": "<why>"\` among the links of boundaries/links.ts`);
        }
    }
    for (const [link, reason] of Object.entries(links)) {
        const [from = "", to = ""] = link.split(" -> ");
        if (!used.has(link)) losses.push(`boundaries/links.ts names the link "${link}", and ${from}/ imports nothing of ${to}/ any more: take the line away`);
        else if (reason.trim() === "") losses.push(`boundaries/links.ts names the link "${link}" with no reason: write why ${from}/ needs ${to}/`);
    }
    return losses;
}

/**
 * Says which modules of lib/ fewer than two top-level folders import. A test imports as its folder does, and a
 * module that another module of lib/ imports is used by the folders that use that one.
 */
export function notShared(sources: Source[]): string[] {
    const modules = sources.map(({ path }) => path).filter((path) => folderOf(path) === "lib" && !isTest(path)).sort();
    const users = new Map(modules.map((path) => [path, new Set<string>()]));
    const inside: [string, string][] = [];
    for (const source of sources) {
        const from = folderOf(source.path);
        for (const { target } of imported(source)) {
            if (!users.has(target)) continue;
            if (from !== "lib") users.get(target)!.add(from);
            else if (!isTest(source.path)) inside.push([source.path, target]);
        }
    }
    // What a module of lib/ needs is needed by whoever uses that module: repeated until nothing is added.
    for (let added = true; added;) {
        added = false;
        for (const [importer, target] of inside) {
            for (const folder of users.get(importer) ?? []) {
                if (users.get(target)!.has(folder)) continue;
                users.get(target)!.add(folder);
                added = true;
            }
        }
    }
    const shared = "lib/ is what two folders share";
    return modules.flatMap((path) => {
        const folders = [...users.get(path)!];
        if (folders.length >= 2) return [];
        return [folders.length === 1 ? `${path} is imported by ${folders[0]}/ alone: ${shared}, so it belongs in ${folders[0]}/` : `${path} is imported by no folder: ${shared}, so take it away`];
    });
}

/**
 * The function names that two or more files declare at their top level, each with those files, sorted. A test file
 * is not read: two tests may each pretend the same thing in their own way.
 */
export function duplicatedNames(sources: Source[]): Map<string, string[]> {
    const declared = new Map<string, Set<string>>();
    const ways = [/^(?:export\s+)?(?:async\s+)?function\s*\*?\s*(\w+)/gm, /^(?:export\s+)?const\s+(\w+)\b[^=\n]*=\s*(?:async\s+)?(?:function\b|(?:<[^>\n]*>)?\([^\n]*=>|\w+\s*=>)/gm];
    for (const { path, text } of sources) {
        if (isTest(path)) continue;
        for (const way of ways) {
            for (const [, name] of text.matchAll(way)) declared.set(name!, (declared.get(name!) ?? new Set()).add(path));
        }
    }
    return new Map([...declared].filter(([, paths]) => paths.size > 1).sort(([a], [b]) => a.localeCompare(b)).map(([name, paths]) => [name, [...paths].sort()]));
}

/** Says when more function names are declared twice than the ceiling allows, with every such name and its files. */
export function aboveCeiling(sources: Source[], ceiling: number): string[] {
    const found = duplicatedNames(sources);
    if (found.size <= ceiling) return [];
    return [
        `${found.size} function names are declared in more than one file, and the ceiling of boundaries/links.ts is ${ceiling}: the ceiling does not rise. Import the function that is there, or put it in lib/ when two folders need it, or give the new one a name that says what is different. The names of today:`,
        ...[...found].map(([name, paths]) => `  ${name}: ${paths.join(", ")}`),
    ];
}
