#!/usr/bin/env node
//MISE description="Measure the built pages in _site with Lighthouse, against the limits in lighthouserc.json, where a project has one"
// Lighthouse CI and the Chrome that it measures with are tools of the platform, at the versions in its mise.toml;
// Lighthouse runs on the Node of the project. It is told where that Chrome is (CHROME_PATH), and takes it before any
// browser of the machine. The libraries that Chrome opens are of the machine: job-image/packages names them.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { costs } from "../costs.ts";
import { machine, workers } from "../machine.ts";
import { foldersWith } from "../projects.ts";
import { run } from "../../lib/run.ts";
import { Failure, task } from "../../lib/task.ts";
import { tool } from "../../lib/tool.ts";

await task(() => {
    const projects = foldersWith("lighthouserc.json");
    if (projects.length === 0) throw new Failure("No project says how good its pages must be: there is no lighthouserc.json at the root or in a folder of the root");
    // Lighthouse starts one Chrome at a time, and nothing here starts a second. This asks only whether the machine has
    // room for that one, and stops with one line when it has not, before the kernel does it half way.
    const here = machine();
    workers(here, costs["measure-pages"], "measure-pages");
    // What the machine had free when the check began: on a runner node, the size of a job VM less this is what the
    // VM had taken already, the number that runner-node/job-needs.ts of the platform keeps and holds that size to.
    console.log(`measure-pages: ${Math.floor(here.memory)} MiB of memory are free before Chrome starts`);
    const lhci = tool("lhci", "npm:@lhci/cli");
    for (const project of projects) {
        if (!existsSync(join(project, "_site/index.html"))) throw new Failure(`Build the site first: mise run build (${join(project, "_site/index.html")} is missing)`);
    }
    const chrome = tool("chrome", "http:chrome-for-testing");
    // Chrome opens libraries of the machine. Where one is missing it says which and ends: one line here, in place of
    // the pages of Lighthouse that would follow.
    if (run(chrome, ["--version"], { capture: true, accept: [...Array(256).keys()] }).status !== 0) {
        throw new Failure(`Chrome for Testing does not start on this machine (${chrome} --version): its line above says which library is missing. The image of a job brings them all: job-image/packages of cocreiamo/platform`);
    }
    for (const project of projects) {
        // The reports stay in .lighthouseci, which git ignores by itself.
        mkdirSync(join(project, ".lighthouseci"), { recursive: true });
        writeFileSync(join(project, ".lighthouseci/.gitignore"), "*\n");
        // Lighthouse reads lighthouserc.json from the folder it runs in.
        run(lhci, ["autorun", "--collect.staticDistDir=_site", "--upload.target=filesystem", "--upload.outputDir=.lighthouseci/reports"], { cwd: project, env: { CHROME_PATH: chrome } });
    }
});
