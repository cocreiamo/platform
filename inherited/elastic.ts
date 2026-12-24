// Elastic: a command starts as many workers as the machine it runs on has room for, so none has the number written
// in it. A number that suits one machine kills the job on a smaller one and leaves a larger one idle. check:shape
// reads the workflows, the actions and the commands of a repository, line by line, as hermetic.ts does, and refuses a
// number of workers above 1, with the line to write instead: the number that `mise run workers` gives (lib/machine.ts).
// It knows the flags below and no other: each means workers on this machine and nothing else. What it does not see is
// said in README.md beside this file. It has no way to silence a line: a line refused wrongly is rewritten, and the
// rule is corrected here.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { costs } from "../lib/costs.ts";
import { isAction, isComment, isWorkflow, ours, taskFolders } from "./hermetic.ts";

/**
 * The flags that say how many to start at a time, in the programs that we met: mise, Bazel and make (`--jobs`), Node
 * (`--test-concurrency`), Jest and Vitest (`--maxWorkers`, `--max-workers`), Playwright (`--workers`), ParaTest
 * (`--processes`), and `--threads` of many. Not `-parallelism` of OpenTofu and not `--concurrency`: those count calls
 * to a service as often as workers (lib/costs.ts, `tofu-parallelism`).
 */
const flags = ["--jobs", "--test-concurrency", "--maxWorkers", "--max-workers", "--workers", "--processes", "--threads"];

/** The variables that give the same number to a program: mise, and the runtime of Go. */
const variables = ["MISE_JOBS", "GOMAXPROCS"];

/** The programs whose `-j` is `--jobs`. In others it is another thing: `tar -j`, `jq -j`. */
const withShortJobs = ["make", "ninja", "bazel", "bazelisk", "mise"];

const before = "(?<![\\w./-])";
/** A whole number, and nothing that makes it another word: `4`, not `4.5`, `4x` or `4.txt`. */
const number = "(\\d+)(?![\\w.])";
const patterns = [
    new RegExp(`${before}(${flags.join("|")})(=| )${number}`, "g"),
    new RegExp(`${before}(${variables.join("|")})( ?[=:] ?)${number}`, "g"),
    new RegExp(`${before}(?:${withShortJobs.join("|")}) (?:.* )?(-j)( ?)${number}`, "g"),
];

/** The numbers of workers that a line fixes, with its quotes, commas and brackets taken away. */
function fixed(line: string): string[] {
    const found: string[] = [];
    for (const pattern of patterns) {
        for (const [, flag, between, count] of line.matchAll(pattern)) {
            // One at a time fits every machine: it is what the formula gives the smallest one.
            if (Number(count) <= 1) continue;
            const ask = (how: string) => `\`${flag}${between}$(mise run workers ${how})\``;
            found.push(`\`${flag}${between}${count}\` starts ${count} at a time on every machine, small or large: write ${ask("<kind>")}, where <kind> is one of ${Object.keys(costs).join(", ")}, or ${ask("--cpu <n> --memory <MiB>")} with what one of them costs. In a TypeScript command, the number that \`mise run workers\` writes`);
        }
    }
    return found;
}

/**
 * Says where the repository in `repository` fixes a number of workers, one line for each, with the file and the
 * line. It reads the workflows, the actions, mise.toml and the folders of the commands.
 */
export function notElastic(repository: string): string[] {
    const miseToml = existsSync(join(repository, "mise.toml")) ? readFileSync(join(repository, "mise.toml"), "utf8") : "";
    const folders = taskFolders(miseToml);
    const losses: string[] = [];
    for (const path of ours(repository)) {
        if (!isWorkflow(path) && !isAction(path) && path !== "mise.toml" && !folders.some((folder) => path.startsWith(`${folder}/`))) continue;
        readFileSync(join(repository, path), "utf8").split("\n").forEach((line, index) => {
            if (isComment(line)) return;
            for (const loss of fixed(line.replace(/["'`,()[\]]/g, " ").replace(/\s+/g, " "))) losses.push(`${path}:${index + 1}: ${loss}`);
        });
    }
    return losses;
}
