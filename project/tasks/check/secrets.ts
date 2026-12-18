#!/usr/bin/env node
//MISE description="No credential in any commit, but in the code of others that .copied files list"
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copied } from "../../../lib/copied.ts";
import { run } from "../../../lib/run.ts";
import { task } from "../../../lib/task.ts";

await task(() => {
    let config = join(import.meta.dirname, "../../secrets.toml");
    const theirs = copied();
    // Their tests and documents hold example keys that open nothing, as the WordPress plugins do.
    if (theirs.length > 0) {
        const extended = join(mkdtempSync(join(tmpdir(), "secrets-")), "secrets.toml");
        writeFileSync(extended, [
            `[extend]\npath = ${JSON.stringify(config)}\n`,
            `[[allowlists]]\ndescription = "The code of others that .copied files list"\npaths = [\n${theirs.map((each) => `  '''${each}''',`).join("\n")}\n]\n`,
        ].join("\n"));
        config = extended;
    }
    run("gitleaks", ["git", "--no-banner", "--redact", "--config", config]);
});
