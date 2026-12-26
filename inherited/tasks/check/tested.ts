#!/usr/bin/env node
//MISE description="A pull request with a `fix` commit changes a test, or says in a commit why it has none: No-test: <the reason>"
// The rule and what it reads are in ../../tested.ts.
import { Failure, task } from "../../../lib/task.ts";
import { pullRequests, untested } from "../../tested.ts";

await task(() => {
    const found = pullRequests(".");
    if (found === undefined) {
        // Said, not passed in silence: a clone that cannot compare has checked nothing.
        console.log("check:tested compared nothing: this clone has no origin/main, the branch that a pull request is read against");
        return;
    }
    const lines = untested(found);
    if (lines.length > 0) throw new Failure(lines.join("\n"));
});
