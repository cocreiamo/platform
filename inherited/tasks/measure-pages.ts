#!/usr/bin/env node
//MISE description="Measure the built pages in _site with Lighthouse, against the limits in lighthouserc.json, where a project has one"
//MISE tools={"npm:@lhci/cli"="0.15.1"}
// 0.16 and later need a chromium-bidi published without proof of origin, which mise refuses (2026-12-15):
// dependency-updates.json keeps Renovate below it.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { foldersWith } from "../../lib/projects.ts";
import { run } from "../../lib/run.ts";
import { Failure, task } from "../../lib/task.ts";

await task(() => {
    const projects = foldersWith("lighthouserc.json");
    if (projects.length === 0) throw new Failure("No project says how good its pages must be: there is no lighthouserc.json at the root or in a folder of the root");
    for (const project of projects) {
        if (!existsSync(join(project, "_site/index.html"))) throw new Failure(`Build the site first: mise run build (${join(project, "_site/index.html")} is missing)`);
        // The reports stay in .lighthouseci, which git ignores by itself.
        mkdirSync(join(project, ".lighthouseci"), { recursive: true });
        writeFileSync(join(project, ".lighthouseci/.gitignore"), "*\n");
        // Lighthouse reads lighthouserc.json from the folder it runs in.
        run("lhci", ["autorun", "--collect.staticDistDir=_site", "--upload.target=filesystem", "--upload.outputDir=.lighthouseci/reports"], { cwd: project });
    }
});
