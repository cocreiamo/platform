#!/usr/bin/env node
//MISE description="No credential in any commit, but in the code of others that .copied files list"
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copied } from "../../../lib/copied.ts";
import { run } from "../../../lib/run.ts";
import { task } from "../../../lib/task.ts";
import { tool } from "../../../lib/tool.ts";
import { logOptions } from "../../secrets-scope.ts";

await task(() => {
    let config = join(import.meta.dirname, "../../secrets.toml");
    const theirs = copied();
    // The commits of Copybara bring the code of others, wherever it was then: they end with this label.
    const copies = run("git", ["log", "--all", "--format=%H", "--extended-regexp", "--grep=^GitOrigin-RevId: [0-9a-f]+$"], { capture: true }).output.split("\n").filter(Boolean);
    // Their tests and documents hold example keys that open nothing, as the WordPress plugins do.
    if (theirs.length > 0 || copies.length > 0) {
        const extended = join(mkdtempSync(join(tmpdir(), "secrets-")), "secrets.toml");
        writeFileSync(extended, [
            `[extend]\npath = ${JSON.stringify(config)}\n`,
            theirs.length === 0 ? "" : `[[allowlists]]\ndescription = "The code of others that .copied files list"\npaths = [\n${theirs.map((each) => `  '''${each}''',`).join("\n")}\n]\n`,
            copies.length === 0 ? "" : `[[allowlists]]\ndescription = "The commits of Copybara"\ncommits = [\n${copies.map((each) => `  "${each}",`).join("\n")}\n]\n`,
        ].join("\n"));
        config = extended;
    }
    run(tool("gitleaks"), ["git", "--no-banner", "--redact", "--config", config, `--log-opts=${logOptions(process.env.CI === "true")}`]);
});
