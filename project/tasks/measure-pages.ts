#!/usr/bin/env node
//MISE description="Measure the built pages in _site with Lighthouse, against the limits in lighthouserc.json"
//MISE tools={"npm:@lhci/cli"="0.17.0"}
import { existsSync } from "node:fs";
import { run } from "../../lib/run.ts";
import { Failure, task } from "../../lib/task.ts";

await task(() => {
    if (!existsSync("_site/index.html")) throw new Failure("Build the site first: mise run build");
    run("lhci", ["autorun", "--collect.staticDistDir=_site"]);
});
