// Proves, with the real Atmos and OpenTofu and the settings of atmos.yaml, that the look sees what a plan would change.
// Learnt on 2026-12-24: with those settings Atmos ends `plan -detailed-exitcode` with 0 when the plan has changes,
// where OpenTofu ends with 2. The nightly look waited for the 2, and so never reported anything.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stringify } from "yaml";
import { run } from "../lib/run.ts";
import { task } from "../lib/task.ts";
import { refusals } from "./destroys.ts";
import { lines, look as lookAt } from "./look.ts";

const look = (component: string, where: Parameters<typeof lookAt>[1]) => lines(lookAt(component, where));

await task(() => {
    // A component that needs no provider and a state in a folder: nothing leaves this computer.
    const root = mkdtempSync(join(tmpdir(), "look-test-"));
    try {
        const [component, project] = [join(root, "components/trial"), join(root, "project")];
        for (const folder of [component, project]) mkdirSync(folder, { recursive: true });
        copyFileSync(join(import.meta.dirname, "atmos.yaml"), join(root, "atmos.yaml"));
        writeFileSync(join(component, "main.tf"), 'variable "made" { type = set(string) }\nresource "terraform_data" "this" {\n  for_each = var.made\n  input    = each.key\n}\n');
        const ask = (made: string[]) => writeFileSync(join(root, "production.yaml"), stringify({
            terraform: { backend_type: "local", backend: { local: {} } },
            components: { terraform: { trial: { vars: { made }, backend: { local: { path: join(root, "trial.tfstate") } } } } },
        }));
        // As provide.ts starts Atmos: in the clone of a project, with the settings of this folder.
        const where = { cwd: project, env: { ATMOS_CLI_CONFIG_PATH: root, ATMOS_BASE_PATH: root } };

        ask(["a", "b"]);
        assert.deepEqual(look("trial", where), ['terraform_data.this["a"]: create', 'terraform_data.this["b"]: create'], "what is asked for and not made is a difference");
        // Atmos wrote these two files for its plan: the apply is the one of OpenTofu, which needs no reviewed plan.
        run("tofu", [`-chdir=${component}`, "apply", "-var-file=production-trial.terraform.tfvars.json", "-auto-approve", "-input=false"], { capture: true });
        assert.deepEqual(look("trial", where), [], "what was applied is no difference");
        ask(["a", "c"]);
        assert.deepEqual(look("trial", where), ['terraform_data.this["b"]: delete', 'terraform_data.this["c"]: create'], "what changed since is a difference");
        // The same real plan, read for what it destroys: refused without the word, let through with it.
        assert.match(refusals({ trial: lookAt("trial", where) }, [], false).join("\n"), /would destroy terraform_data\.this\["b"\], and resources\.yaml does not say so\.\n.*destroys: \[trial\.b\]/);
        assert.deepEqual(refusals({ trial: lookAt("trial", where) }, ["trial.b"], true), []);
        ask(["a", "b"]);
        writeFileSync(join(component, "main.tf"), "nothing that OpenTofu can read");
        console.log("Next, a plan that cannot be made: the error that follows is the one this test asks for");
        assert.throws(() => look("trial", where), /atmos terraform ended with 1/, "a plan that cannot be made is not an answer");
        console.log("The look sees what a plan would change, and what it would not");
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
