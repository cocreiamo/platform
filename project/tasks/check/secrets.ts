#!/usr/bin/env node
//MISE description="No credential in any commit"
import { join } from "node:path";
import { run } from "../../../lib/run.ts";
import { task } from "../../../lib/task.ts";

await task(() => void run("gitleaks", ["git", "--no-banner", "--redact", "--config", join(import.meta.dirname, "../../secrets.toml")]));
