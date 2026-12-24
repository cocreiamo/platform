#!/usr/bin/env node
// Moves the repository in the current folder to the release of the platform that this file is part of. A repository
// cannot inherit this command: what it inherits is of the release it follows now, and this is of the next one. So a
// person fetches the release and runs the file, with the Node that mise brings:
//
//   git clone --depth 1 --branch <version> https://github.com/cocreiamo/platform.git <folder>
//   mise exec node@24 -- node <folder>/migrate/migrate.ts
//
// Then read what it printed: README.md says the rest, under "Moving a repository to a breaking release".
import { join } from "node:path";
import { task } from "../lib/task.ts";
import { migrate } from "./migration.ts";

await task(() => migrate(process.cwd(), join(import.meta.dirname, "..")));
