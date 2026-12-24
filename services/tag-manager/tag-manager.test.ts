import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { missingConfiguration, secretOf, tagManagerServer, workerSettings } from "./tag-manager.ts";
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
test("names the domains at every publish, so that the first one is like the others", () => {
    assert.deepEqual(workerSettings("example.com", STORE).routes, [{ pattern: "tags.example.com", custom_domain: true }, { pattern: "tags-preview.example.com", custom_domain: true }]);
    assert.doesNotMatch(readFileSync("services/tag-manager/publish.ts", "utf8"), /--create/);
});
test("the Worker reads its container configuration from the store, under its own name, and holds no secret of its own", () => {
    assert.deepEqual(workerSettings("example.com", STORE).secrets_store_secrets, [{ binding: "CONTAINER_CONFIGURATION", store_id: STORE, secret_name: "tag-manager-example-container-configuration" }]);
    assert.equal(secretOf("tag-manager-example"), "tag-manager-example-container-configuration");
    // The Worker and what publishes it name the binding alike.
    assert.match(readFileSync("services/tag-manager/src/index.ts", "utf8"), /this\.env\.CONTAINER_CONFIGURATION\.get\(\)/);
});
test("publishing never writes the container configuration: a person enters it in the store, and is told where when it is missing", () => {
    // Neither on the Worker nor in the store, and nothing is read from the standard input.
    assert.doesNotMatch(readFileSync("services/tag-manager/publish.ts", "utf8"), /"secret"|"secrets-store"|readFileSync\(0/);
    const said = missingConfiguration("tag-manager-example", "0a1b");
    assert.match(said, /account 0a1b has no secret named tag-manager-example-container-configuration/);
    assert.match(said, /Cloudflare dashboard.*Secrets Store.*Create secret.*scope Workers/s);
});
