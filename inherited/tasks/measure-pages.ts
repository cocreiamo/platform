#!/usr/bin/env node
//MISE description="Measure the built pages in _site with Lighthouse, against the limits in lighthouserc.json"
//MISE tools={"npm:@lhci/cli"="0.15.1"}
// 0.16 and later need a chromium-bidi published without proof of origin, which mise refuses (2026-12-15):
// dependency-updates.json keeps Renovate below it.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { run } from "../../lib/run.ts";
import { Failure, task } from "../../lib/task.ts";

await task(() => {
    if (!existsSync("_site/index.html")) throw new Failure("Build the site first: mise run build");
    // The reports stay in .lighthouseci, which git ignores by itself.
    mkdirSync(".lighthouseci", { recursive: true });
    writeFileSync(".lighthouseci/.gitignore", "*\n");
    run("lhci", ["autorun", "--collect.staticDistDir=_site", "--upload.target=filesystem", "--upload.outputDir=.lighthouseci/reports"]);
});
