import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./until.ts";

test("what is waited for is given as soon as it is there, and asked for no more", async () => {
    let asked = 0;
    assert.equal(await until("the third answer", () => (++asked === 3 ? "there" : undefined), { seconds: 5, pause: 1 }), "there");
    assert.equal(asked, 3);
    assert.equal(await until("an answer that comes later", async () => 7, { seconds: 5, pause: 1 }), 7);
});

test("what never comes is a failure that says what was waited for, how long, and what there was instead: never a wait that ends in silence", async () => {
    let asked = 0;
    await assert.rejects(until("the server answers", () => void asked++, { seconds: 0.05, pause: 10, instead: () => "the server wrote: no such port" }), /^Error: After 0\.05 seconds: the server answers\nthe server wrote: no such port$/);
    assert.ok(asked >= 2, "it asked once and gave up");
    await assert.rejects(until("the server answers", () => undefined, { seconds: 0.01, pause: 1 }), /^Error: After 0\.01 seconds: the server answers$/);
});

test("zero, an empty text and false are not answers: only what is there ends the wait", async () => {
    const answers = [0, "", false, null, undefined, "port 8080"];
    assert.equal(await until("a port", () => answers.shift(), { seconds: 5, pause: 1 }), "port 8080");
});
