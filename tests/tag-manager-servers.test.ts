import assert from "node:assert/strict";
import { test } from "node:test";
import { tagManagerServer, workerSettings } from "../lib/tag-manager-server.ts";
import { environmentOf, serverFor } from "../serve-tag-manager-from-site-subdomain/src/servers.ts";

test("sends the preview hostname to the preview server, in any case, and the others to the tagging server", () => {
    assert.equal(serverFor("Metrics-Preview.example.com", "metrics-preview.example.com"), "preview");
    assert.equal(serverFor("metrics.example.com", "metrics-preview.example.com"), "tagging");
    assert.equal(serverFor("worker.example.workers.dev", "metrics-preview.example.com"), "tagging");
});
test("starts the preview server without a preview address, and points the tagging server at it", () => {
    assert.deepEqual(environmentOf("preview", "abc", "p.example.com"), { CONTAINER_CONFIG: "abc", RUN_AS_PREVIEW_SERVER: "true" });
    assert.deepEqual(environmentOf("tagging", "abc", "p.example.com"), { CONTAINER_CONFIG: "abc", PREVIEW_SERVER_URL: "https://p.example.com" });
});
test("says where to find the configuration when it is missing", () => {
    assert.throws(() => environmentOf("tagging", "", "p.example.com"), /Manually provision tagging server/);
});
test("takes every name from the domain", () => {
    assert.deepEqual(tagManagerServer("example.com"), { worker: "tag-manager-server-example", tagging: "metrics.example.com", preview: "metrics-preview.example.com" });
});
for (const domain of ["", "example", "https://example.com", "example.com/a", "a\nb.com", "-a.com"]) {
    test(`refuses ${JSON.stringify(domain)} as a domain`, () => assert.throws(() => tagManagerServer(domain), /not a domain/));
}
test("names the domains only when a person creates them", () => {
    assert.equal("routes" in workerSettings("example.com", { withDomains: false }), false);
    assert.deepEqual(workerSettings("example.com", { withDomains: true }).routes?.map((route) => route.pattern), ["metrics.example.com", "metrics-preview.example.com"]);
});
