// Proves that Atmos reads what request.ts writes as it is meant: the right component, values and state.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { stringify } from "yaml";
import { run } from "../lib/run.ts";
import { task } from "../lib/task.ts";
import { stackOf } from "./request.ts";

await task(() => {
    const content = "v=spf1 include:example.net ~all ${HOME} $(id)";
    const text = stringify({ version: 1, domain: { name: "example.com", records: { mail: { type: "TXT", content } } } });
    writeFileSync(join(import.meta.dirname, "production.yaml"), stringify(stackOf(text, { id: "42", name: "cocreiamo/example" }, { domain: ["1"] })));
    const read = run("atmos", ["describe", "component", "domain", "--stack", "production", "--format", "json"], { capture: true, cwd: import.meta.dirname }).output;
    const { vars, backend } = JSON.parse(read) as Record<string, unknown>;
    assert.deepEqual(vars, { name: "example.com", repository: "42", repository_name: "cocreiamo/example", held: ["1"], records: { mail: { type: "TXT", content } } });
    assert.equal((backend as { key: string }).key, "42/domain.tfstate");
    console.log("Atmos reads the request as it is meant");
});
