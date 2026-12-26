// `mise run job-image:renew`: the line of verify.yml for the image of the files of main, on a branch with its pull
// request. What it reads and what it refuses are in renewal.ts. It needs gh signed in, and nothing else of the machine.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { run } from "../lib/run.ts";
import { task } from "../lib/task.ts";
import { tool } from "../lib/tool.ts";
import { renew } from "./renewal.ts";

await task(async () => {
    const gh = tool("gh");
    const root = join(import.meta.dirname, "..");
    console.log(await renew({
        git: (args) => run("git", args, { cwd: root, capture: true }).output.trim(),
        gh: (args) => {
            const done = spawnSync(gh, args, { cwd: root, encoding: "utf8" });
            return { status: done.status ?? 1, output: `${done.stdout ?? ""}${done.status === 0 ? "" : (done.stderr ?? "")}` };
        },
        tell: (line) => console.log(line),
    }, { root }));
});
