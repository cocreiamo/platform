#!/usr/bin/env node
//MISE description="Measure the built pages in _site with Lighthouse, against the limits in lighthouserc.json, where a project has one"
// Lighthouse CI is a tool of the platform, at the version in its mise.toml; it runs on the Node of the project.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { costs } from "../../lib/costs.ts";
import { machine, workers } from "../../lib/machine.ts";
import { foldersWith } from "../../lib/projects.ts";
import { run } from "../../lib/run.ts";
import { Failure, task } from "../../lib/task.ts";
import { tool } from "../../lib/tool.ts";

await task(() => {
    const projects = foldersWith("lighthouserc.json");
    if (projects.length === 0) throw new Failure("No project says how good its pages must be: there is no lighthouserc.json at the root or in a folder of the root");
    // Lighthouse starts one Chrome at a time, and nothing here starts a second. This asks only whether the machine has
    // room for that one, and stops with one line when it has not, before the kernel does it half way.
    workers(machine(), costs["measure-pages"], "measure-pages");
    const lhci = tool("lhci", "npm:@lhci/cli");
    for (const project of projects) {
        if (!existsSync(join(project, "_site/index.html"))) throw new Failure(`Build the site first: mise run build (${join(project, "_site/index.html")} is missing)`);
        // The reports stay in .lighthouseci, which git ignores by itself.
        mkdirSync(join(project, ".lighthouseci"), { recursive: true });
        writeFileSync(join(project, ".lighthouseci/.gitignore"), "*\n");
        // Lighthouse reads lighthouserc.json from the folder it runs in.
        run(lhci, ["autorun", "--collect.staticDistDir=_site", "--upload.target=filesystem", "--upload.outputDir=.lighthouseci/reports"], { cwd: project });
    }
});
