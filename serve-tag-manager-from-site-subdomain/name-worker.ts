import { tagManagerServer } from "./tag-manager-server.ts";
import { hand, required } from "../lib/inputs.ts";
import { task } from "../lib/task.ts";

await task(() => hand("GITHUB_OUTPUT", { name: tagManagerServer(required(["DOMAIN"]).DOMAIN).worker }));
