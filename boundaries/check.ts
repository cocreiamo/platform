// check:boundaries: reads every TypeScript file of the repository that is ours and says where a boundary is crossed.
// The rules are in boundaries.ts, what they allow today in links.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { aboveCeiling, crossings, notShared } from "./boundaries.ts";
import { DUPLICATED_NAMES_CEILING, links } from "./links.ts";
import { ours } from "../inherited/hermetic.ts";
import { Failure, task } from "../lib/task.ts";

const root = join(import.meta.dirname, "..");

await task(() => {
    const sources = ours(root).filter((path) => path.endsWith(".ts")).map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }));
    const losses = [...crossings(sources, links), ...notShared(sources), ...aboveCeiling(sources, DUPLICATED_NAMES_CEILING)];
    if (losses.length > 0) throw new Failure(["The folders of this repository have lost their boundaries:", ...losses].join("\n"));
});
