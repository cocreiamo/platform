#!/usr/bin/env node
//MISE description="Print the path of a new file that keeps what this run of the tests writes: node --test … --test-reporter=spec --test-reporter-destination=$(mise run test-output)"
//MISE quiet=true
// For the command `test` of a project. Only the path is written to the output, so a shell takes it as it is; the
// reader is told where the file is beside it. inherited/test-output.ts says where that is and how long it stays.
import { tmpdir } from "node:os";
import { task } from "../../lib/task.ts";
import { newFile } from "../test-output.ts";

await task(() => {
    const file = newFile(tmpdir(), process.cwd(), new Date(), process.pid);
    console.error(`What these tests write is kept in ${file}`);
    console.log(file);
});
