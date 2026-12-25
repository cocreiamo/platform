// Run by update-dependencies.yml before Renovate: says whether Renovate starts, and gives it the repositories that
// it visits at this look, with the rule that holds the newest release of the platform back in those whose turn has
// not come. roll-out.ts says how that is decided.
import { github } from "../lib/github.ts";
import { hand, required } from "../lib/inputs.ts";
import { task } from "../lib/task.ts";
import { look, namesOfThePlatform } from "./roll-out.ts";

await task(async () => {
    const { GH_TOKEN, GITHUB_REPOSITORY } = required(["GH_TOKEN", "GITHUB_REPOSITORY"]);
    const { run, config, lines } = await look(github(GH_TOKEN), { platform: GITHUB_REPOSITORY, names: namesOfThePlatform(), now: new Date() });
    console.log(lines.join("\n"));
    hand("GITHUB_OUTPUT", { run: String(run), config });
});
