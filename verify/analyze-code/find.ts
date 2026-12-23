// Hands the next job of verify-project.yml the languages of the project and the CodeQL settings that skip the code of others.
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { codeqlLanguages, ignoredPaths } from "./languages.ts";
import { copied } from "../../lib/copied.ts";
import { hand, required } from "../../lib/inputs.ts";
import { run } from "../../lib/run.ts";
import { task } from "../../lib/task.ts";

await task(() => {
    process.chdir(required(["PROJECT"]).PROJECT);
    const tracked = (patterns: string[]) => run("git", ["ls-files", "-z", "--", ...patterns], { capture: true }).output.split("\0").filter(Boolean);
    const languages = codeqlLanguages(tracked([]), copied());
    const ignored = tracked([".copied", "**/.copied"]).flatMap((file) => ignoredPaths(readFileSync(file, "utf8"), dirname(file)));
    // JSON is YAML on one line, as CodeQL reads its settings and GitHub its outputs.
    hand("GITHUB_OUTPUT", { languages: JSON.stringify(languages), config: JSON.stringify(ignored.length > 0 ? { "paths-ignore": ignored } : {}) });
    console.log(languages.length > 0 ? `CodeQL reads ${languages.map(({ language }) => language).join(", ")}` : "CodeQL has no language to read here");
});
