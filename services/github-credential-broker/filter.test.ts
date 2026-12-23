import assert from "node:assert/strict";
import { test } from "node:test";
import { mayBeOurs } from "./filter.ts";

const ISSUER = "https://token.actions.githubusercontent.com";
const token = (claims: unknown) => `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.c2ln`;
const ask = (authorization?: string, path = "/sts/exchange?scope=a&identity=b") =>
    new Request(`https://broker.test${path}`, authorization ? { headers: { authorization } } : {});

test("a job of the organization passes", () => {
    assert.equal(mayBeOurs(ask(`Bearer ${token({ iss: ISSUER, repository_owner_id: "1" })}`), "1"), true);
});
for (const [what, request] of [
    ["no token", ask()],
    ["not a token", ask("Bearer abc")],
    ["claims that are not JSON", ask("Bearer e30.e30x.c2ln")],
    ["another organization", ask(`Bearer ${token({ iss: ISSUER, repository_owner_id: "2" })}`)],
    ["another issuer", ask(`Bearer ${token({ iss: "https://elsewhere.test", repository_owner_id: "1" })}`)],
    ["another path", ask(`Bearer ${token({ iss: ISSUER, repository_owner_id: "1" })}`, "/")],
] as const) {
    test(`${what} does not wake the container`, () => assert.equal(mayBeOurs(request, "1"), false));
}
