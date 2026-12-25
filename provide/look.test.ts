import assert from "node:assert/strict";
import { test } from "node:test";
import { changesIn, plannedIn } from "./look.ts";

// As OpenTofu 1.13.11 writes them with `show -json <plan>`, cut to what is read. test-look.ts asks the real one.
const plan = (more: object): string => JSON.stringify({ format_version: "1.2", terraform_version: "1.13.11", planned_values: { root_module: {} }, timestamp: "2026-12-24T15:52:47Z", errored: false, ...more });
const record = (key: string, actions: string[], more: object = {}) => ({ address: `cloudflare_dns_record.this["${key}"]`, mode: "managed", change: { actions, ...more } });

test("a plan that changes nothing has nothing to say", () => {
    // With no resource at all, OpenTofu leaves `resource_changes` out.
    assert.deepEqual(changesIn(plan({})), []);
    assert.deepEqual(changesIn(plan({ resource_changes: [record("shop", ["no-op"]), record("mail", ["no-op"])], output_changes: { zone: { actions: ["no-op"] } } })), []);
});

test("every resource that the plan would touch is named, with what would be done to it", () => {
    const shown = plan({
        resource_changes: [
            record("shop", ["update"]), record("mail", ["no-op"]), record("old", ["delete"]), record("new", ["create"]), record("moved", ["delete", "create"]),
            // Taken over as it is, or under another address: nothing changes online, and the plan is not empty.
            record("adopted", ["no-op"], { importing: { id: "zone/1" } }),
            { ...record("renamed", ["no-op"]), previous_address: 'cloudflare_dns_record.this["before"]' },
        ],
        output_changes: { zone: { actions: ["create"] } },
    });
    assert.deepEqual(changesIn(shown), [
        'cloudflare_dns_record.this["adopted"]: import',
        'cloudflare_dns_record.this["moved"]: delete, create',
        'cloudflare_dns_record.this["new"]: create',
        'cloudflare_dns_record.this["old"]: delete',
        'cloudflare_dns_record.this["renamed"]: move',
        'cloudflare_dns_record.this["shop"]: update',
        "output zone: create",
    ]);
});

test("each thing is given with what would be done to it, and a resource is told from an output", () => {
    const shown = plan({ resource_changes: [record("old", ["delete"]), record("moved", ["delete", "create"]), record("mail", ["no-op"])], output_changes: { zone: { actions: ["delete"] } } });
    assert.deepEqual(plannedIn(shown), [
        { what: 'cloudflare_dns_record.this["moved"]', done: ["delete", "create"], resource: true },
        { what: 'cloudflare_dns_record.this["old"]', done: ["delete"], resource: true },
        { what: "output zone", done: ["delete"], resource: false },
    ]);
});

test("in a job of GitHub, the lines that Atmos writes for GitHub are not part of the answer", () => {
    assert.deepEqual(changesIn(`::group::tofu show\n${plan({ resource_changes: [record("shop", ["update"])] })}\n::endgroup::\n`), ['cloudflare_dns_record.this["shop"]: update']);
});

// "Nothing would change" is said only by a whole plan that says it: the nightly look passes on that answer.
test("an answer that is not a whole plan is never read as nothing to change", () => {
    const wrong: [string, RegExp][] = [
        ["", /JSON/],
        ["Error: Failed to read the given file as a state or plan file", /JSON/],
        ["null", /format 1/],
        [JSON.stringify({ format_version: "2.0", planned_values: {}, errored: false }), /format 1/],
        // What the same command writes for a state, and for no state at all.
        [JSON.stringify({ format_version: "1.0", terraform_version: "1.13.11", values: { root_module: {} } }), /not answer with a plan/],
        [JSON.stringify({ format_version: "1.0" }), /not answer with a plan/],
        [plan({ errored: true }), /did not end well/],
        [plan({ errored: undefined }), /did not end well/],
        [plan({ resource_changes: [{ address: "a.b" }] }), /does not say what it would do to a\.b/],
        [plan({ resource_changes: [record("shop", [])] }), /does not say what it would do/],
    ];
    for (const [shown, message] of wrong) assert.throws(() => changesIn(shown), message, shown);
});
