#!/usr/bin/env node
//MISE description="Every check that needs no build; it also runs before a push. A project adds its own as check:<name>"
// The checks run side by side, as many as this machine has room for (lib/machine.ts). mise by itself starts 8 on
// every machine: `jobs`, https://mise.jdx.dev/configuration/settings.html#jobs.
import { costs } from "../../lib/costs.ts";
import { machine, workers } from "../../lib/machine.ts";
import { run } from "../../lib/run.ts";
import { task } from "../../lib/task.ts";

await task(() => {
    run("mise", ["run", "--jobs", String(workers(machine(), costs.check, "check")), "check:*"]);
});
