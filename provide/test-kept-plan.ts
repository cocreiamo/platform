// Proves, with the real Atmos and OpenTofu and the settings of atmos.yaml, what the plan of the merge queue rests on:
// a plan is kept under the commit it was made at; `keepUnder` of queue.ts keeps it under one more commit; a deploy
// at such a commit applies that plan when it is still true, refuses it when it is not, and refuses to apply with no
// plan at all. Run again after the apply, it is refused as no longer true, and reviewed-plan.ts reads that as applied.
//
// The plans are kept in a folder here, where a job keeps them as artifacts of GitHub: the one setting that differs.
// Outside a job Atmos takes the commit from ATMOS_CI_SHA; in a job, from the clone it is started in. Not proven here,
// because it needs GitHub: that a job finds the plan by the tree of its commit, or by the pull request merged as it.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import { run, runAndRead } from "../lib/run.ts";
import { task } from "../lib/task.ts";
import { lines, look } from "./look.ts";
import { keepUnder } from "./queue.ts";
import { outcomeOf } from "./reviewed-plan.ts";

/** The commit that the queue tested, the last commit of a pull request tested there, and one that nothing was kept for. */
const [TESTED, HEAD, OTHER] = ["1".repeat(40), "2".repeat(40), "3".repeat(40)];

await task(async () => {
    const root = mkdtempSync(join(tmpdir(), "kept-plan-test-"));
    try {
        const [component, project, kept] = [join(root, "components/trial"), join(root, "project"), join(root, "kept")];
        for (const folder of [component, project]) mkdirSync(folder, { recursive: true });
        const settings = parse(readFileSync(join(import.meta.dirname, "atmos.yaml"), "utf8")) as { components: { terraform: { planfiles: { verify: string; required: boolean; stores: Record<string, unknown> } } } };
        const { planfiles } = settings.components.terraform;
        assert.deepEqual([planfiles.verify, planfiles.required], ["fail", true], "the two settings that this test is about");
        planfiles.stores = { github: { type: "local/dir", options: { path: kept } } };
        writeFileSync(join(root, "atmos.yaml"), stringify(settings));
        writeFileSync(join(component, "main.tf"), 'variable "made" { type = set(string) }\nresource "terraform_data" "this" {\n  for_each = var.made\n  input    = each.key\n}\n');
        const ask = (made: string[]) => writeFileSync(join(root, "production.yaml"), stringify({
            terraform: { backend_type: "local", backend: { local: {} } },
            components: { terraform: { trial: { vars: { made }, backend: { local: { path: join(root, "trial.tfstate") } } } } },
        }));
        // As provide.ts starts Atmos, but told that it is in no job of GitHub, and at which commit it is.
        const at = (commit: string) => ({ cwd: project, env: { ATMOS_CLI_CONFIG_PATH: root, ATMOS_BASE_PATH: root, GITHUB_ACTIONS: undefined, ATMOS_CI_SHA: commit } });
        const keptUnder = (commit: string) => existsSync(join(kept, `production/trial/${commit}.tfplan.tar`));
        const deploy = (commit: string) => runAndRead("atmos", ["terraform", "deploy", "trial", "--stack", "production", "--ci"], at(commit));
        const made = () => lines(look("trial", at(OTHER)));

        // The queue: the plan is made at the commit it tested, and kept also under the pull request tested there.
        ask(["a", "b"]);
        run("atmos", ["terraform", "plan", "trial", "--stack", "production", "--ci"], at(TESTED));
        assert.ok(keptUnder(TESTED), "a plan is kept under the commit it was made at");
        run("atmos", keepUnder("trial", HEAD), at(TESTED));
        assert.ok(keptUnder(HEAD) && !keptUnder(OTHER), "and under the commit that is named, and no other");

        // Main, at a commit that nothing was kept for.
        console.log("Next, three deploys that Atmos must refuse: the errors that follow are the ones this test asks for");
        const withNoPlan = await deploy(OTHER);
        assert.notEqual(withNoPlan.status, 0);
        assert.match(withNoPlan.output, /no stored planfile was found to verify against/, "with no plan kept, nothing is applied");
        // Main, where the file is no longer the one that was planned.
        ask(["a", "c"]);
        const noLongerTrue = await deploy(HEAD);
        assert.equal(outcomeOf(noLongerTrue, made), "failed", "a plan that is no longer true is refused");
        assert.match(noLongerTrue.output, /stored plan differs from current state/);
        assert.deepEqual(made(), ['terraform_data.this["a"]: create', 'terraform_data.this["c"]: create'], "and nothing was applied");
        // Main, with the file that was planned.
        ask(["a", "b"]);
        assert.equal(outcomeOf(await deploy(HEAD), made), "applied");
        assert.deepEqual(made(), [], "what was planned is what was applied");
        // The next merge of the same test finds the same plan, with nothing left to change.
        const again = await deploy(TESTED);
        assert.notEqual(again.status, 0);
        assert.equal(outcomeOf(again, made), "applied before");
        console.log("A plan kept under a commit is applied there when it is still true, and only then");
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
