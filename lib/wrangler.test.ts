import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ours } from "../inherited/hermetic.ts";
import { WRANGLER } from "./wrangler.ts";

const root = join(import.meta.dirname, "..");

test("every command that starts wrangler takes its path from the one place", () => {
    // A test may write a pretended wrangler at that path: it is the path that the command is given.
    // services/status/build.ts builds the copy of UptimeFlare with the wrangler that their lock names, in their folder: another program.
    const elsewhere = ["lib/wrangler.ts", "services/status/build.ts"];
    const commands = ours(root).filter((path) => path.endsWith(".ts") && !path.endsWith(".test.ts") && !elsewhere.includes(path));
    const naming = commands.filter((path) => /node_modules\/\.bin\/wrangler|npx[^\n]*\bwrangler\b/.test(readFileSync(join(root, path), "utf8")));
    assert.deepEqual(naming, [], "import WRANGLER from lib/wrangler.ts");
    assert.ok(commands.some((path) => readFileSync(join(root, path), "utf8").includes("WRANGLER")), "no command was read");
    assert.equal(WRANGLER, "node_modules/.bin/wrangler");
});
