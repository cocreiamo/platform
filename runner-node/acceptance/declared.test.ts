// The reader of declared.ts against a real YAML parser, on the real files. It runs in the repository, with
// `mise run test`: the node has no YAML parser, which is why declared.ts reads the files itself.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { flatYaml } from "./declared.ts";

for (const file of ["pins.yml", "job-needs.yml", "roles/runner_node/defaults/main.yml"]) {
    test(`${file} is read as YAML reads it`, () => {
        const text = readFileSync(join(import.meta.dirname, "..", file), "utf8");
        assert.deepEqual(flatYaml(text, file), parse(text));
    });
}

test("the overrides that README.md and prove.sh write are read as YAML reads them", () => {
    const text = "runner_node_slots: 2\nrunner_node_idle_vms: 2\nrunner_node_vm_memory_mib: 2048\nrunner_node_vm_memory_least_mib: 2048\nrunner_node_zfs_arc_max_mib: 512\n";
    assert.deepEqual(flatYaml(text, "overrides.yml"), parse(text));
});
