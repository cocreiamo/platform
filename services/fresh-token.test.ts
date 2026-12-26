import assert from "node:assert/strict";
import { test } from "node:test";
import { withFreshToken } from "./fresh-token.ts";
import { Failure } from "../lib/task.ts";

const failing = (times: number, error: Error) => {
    const command = () => {
        command.runs++;
        if (times-- > 0) throw error;
    };
    command.runs = 0;
    return command;
};

test("repeats a command until the token is honored, and not for ever", async () => {
    const command = failing(2, new Failure("refused"));
    await withFreshToken(command, 5, 0);
    assert.equal(command.runs, 3);
    const broken = failing(99, new Failure("refused"));
    await assert.rejects(withFreshToken(broken, 5, 0), /refused/);
    assert.equal(broken.runs, 5);
});

test("does not repeat a bug", async () => {
    const command = failing(1, new TypeError("bug"));
    await assert.rejects(withFreshToken(command, 5, 0), TypeError);
    assert.equal(command.runs, 1);
});
