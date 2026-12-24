import assert from "node:assert/strict";
import { test } from "node:test";
import { outcomeOf } from "./reviewed-plan.ts";

// As Atmos 1.235.1 writes it.
const STALE = "Error: plan verification failed: stored plan differs from current state\n";
const never = (): string[] => assert.fail("no new plan is needed to know this");

test("a deploy that ended well applied the plan, and nothing is planned again", () => {
    assert.equal(outcomeOf({ status: 0, output: "Apply complete!" }, never), "applied");
    // Whatever it wrote: only how it ended counts.
    assert.equal(outcomeOf({ status: 0, output: STALE }, never), "applied");
});

test("a stale plan with nothing left to change was applied before: the run passes", () => {
    assert.equal(outcomeOf({ status: 1, output: `Planning...\n${STALE}` }, () => []), "applied before");
});

test("a stale plan with something left to change fails, and so does one that cannot be planned again", () => {
    assert.equal(outcomeOf({ status: 1, output: STALE }, () => ['cloudflare_dns_record.this["shop"]: update']), "failed");
    assert.throws(() => outcomeOf({ status: 1, output: STALE }, () => { throw new Error("atmos terraform ended with 1"); }), /ended with 1/);
});

test("a deploy that failed for any other reason fails, without planning again", () => {
    for (const output of ["", "Error: plan verification failed: no stored planfile was found to verify against", "Error: creating DNS record: 403"]) {
        assert.equal(outcomeOf({ status: 1, output }, never), "failed", output);
    }
});
