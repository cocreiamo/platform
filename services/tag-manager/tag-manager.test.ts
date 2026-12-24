import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { secretOf, tagManagerServer, workerSettings } from "./tag-manager.ts";
import { environmentOf, serverFor } from "./src/servers.ts";

test("sends the preview hostname to the preview server, in any case, and the others to the tagging server", () => {
    assert.equal(serverFor("Tags-Preview.example.com", "tags-preview.example.com"), "preview");
    assert.equal(serverFor("tags.example.com", "tags-preview.example.com"), "tagging");
    assert.equal(serverFor("worker.example.workers.dev", "tags-preview.example.com"), "tagging");
});
test("starts the preview server without a preview address, and points the tagging server at it", () => {
    assert.deepEqual(environmentOf("preview", "abc", "p.example.com"), { CONTAINER_CONFIG: "abc", RUN_AS_PREVIEW_SERVER: "true" });
    assert.deepEqual(environmentOf("tagging", "abc", "p.example.com"), { CONTAINER_CONFIG: "abc", PREVIEW_SERVER_URL: "https://p.example.com" });
});
test("says where to find the configuration when it is missing", () => {
    assert.throws(() => environmentOf("tagging", "", "p.example.com"), /Manually provision tagging server/);
});
test("takes every name from the domain", () => {
    assert.deepEqual(tagManagerServer("example.com"), { worker: "tag-manager-example", tagging: "tags.example.com", preview: "tags-preview.example.com" });
});
for (const domain of ["", "example", "https://example.com", "example.com/a", "a\nb.com", "-a.com"]) {
    test(`refuses ${JSON.stringify(domain)} as a domain`, () => assert.throws(() => tagManagerServer(domain), /not a domain/));
}
const STORE = "0123456789abcdef0123456789abcdef";
test("names the domains only when a person creates them", () => {
    assert.equal("routes" in workerSettings("example.com", { withDomains: false, store: STORE }), false);
    assert.deepEqual(workerSettings("example.com", { withDomains: true, store: STORE }).routes?.map((route) => route.pattern), ["tags.example.com", "tags-preview.example.com"]);
});
test("the Worker reads its container configuration from the store, under its own name, and holds no secret of its own", () => {
    assert.deepEqual(workerSettings("example.com", { withDomains: false, store: STORE }).secrets_store_secrets, [{ binding: "CONTAINER_CONFIGURATION", store_id: STORE, secret_name: "tag-manager-example-container-configuration" }]);
    assert.equal(secretOf("tag-manager-example"), "tag-manager-example-container-configuration");
    // The Worker and what publishes it name the binding alike.
    assert.match(readFileSync("services/tag-manager/src/index.ts", "utf8"), /this\.env\.CONTAINER_CONFIGURATION\.get\(\)/);
    assert.doesNotMatch(readFileSync("services/tag-manager/publish.ts", "utf8"), /"secret", "put"/);
});
