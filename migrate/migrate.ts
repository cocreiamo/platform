#!/usr/bin/env node
// Moves the repository in the current folder to the release of the platform that this file is part of. A repository
// cannot inherit this command: what it inherits is of the release it follows now, and this is of the next one. So a
// person fetches the release and runs the file. mise brings the Node, and does not read the mise.toml of the folder
// for it (--no-config): in a fresh clone nobody trusted that file yet, and the migration itself asks mise to trust it.
//
//   git clone --depth 1 --branch <version> https://github.com/cocreiamo/platform.git <folder>
//   mise --no-config exec node@24 -- node <folder>/migrate/migrate.ts
//
// Then read what it printed: README.md says the rest, under "Moving a repository to a breaking release".
import { join } from "node:path";
import { task } from "../lib/task.ts";
import { migrate } from "./migration.ts";

await task(() => migrate(process.cwd(), join(import.meta.dirname, "..")));
