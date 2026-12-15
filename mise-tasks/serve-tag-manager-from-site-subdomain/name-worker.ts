#!/usr/bin/env node
//MISE description="Tell the next steps of the job the name of the Worker of a domain (called by the workflow)"
import { tagManagerServer } from "../../lib/tag-manager-server.ts";
import { hand, required, task } from "../../lib/task.ts";

await task(() => hand("GITHUB_OUTPUT", { name: tagManagerServer(required(["DOMAIN"]).DOMAIN).worker }));
