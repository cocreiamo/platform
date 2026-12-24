// One environment, in the jobs. Every job that runs a command installs mise through .github/actions/mise first, and
// that action closes the PATH of the job (lib/close-the-path.ts): its steps find the tools that a lock names and the
// programs of lib/of-the-machine.json, on a runner of GitHub as on the runner of an organization. And the image of
// that runner installs the packages of that same file, by reading it.
//
// No list of jobs is kept: a new job is read on its first day.
//
// What it does not prove: that GitHub gives the next steps the PATH that the action wrote. No test here starts a job.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { ofTheMachine } from "../lib/of-the-machine.ts";
import { jobs, ownSteps, type Step } from "./workflow-jobs.ts";

const root = join(import.meta.dirname, "..");
const MISE = "$/.github/actions/mise";

/**
 * The one workflow whose steps start programs with the PATH of the machine: it judges the machine, and must not need
 * what it is there to judge. Its steps name what they start, and install nothing.
 */
const JUDGES_THE_MACHINE = ".github/workflows/runner-canary.yml";

/** Whether a step starts a program: by a line of its own, or inside an action of this repository. */
const startsAProgram = (step: Step): boolean => step.run !== undefined || (step.uses !== MISE && (ownSteps(step.uses) ?? []).some(startsAProgram));

test("the action that installs mise closes the PATH of the job as its last step, with the Node of the platform", () => {
    const { steps } = (parse(readFileSync(join(root, ".github/actions/mise/action.yml"), "utf8")) as { runs: { steps: Step[] } }).runs;
    assert.ok(steps[0]!.uses?.startsWith("jdx/mise-action@"), "mise is installed first");
    const last = steps.at(-1)!;
    assert.match(last.run ?? "", /^mise exec --cd "\$PLATFORM" node -- node "\$PLATFORM\/lib\/close-the-path\.ts"$/);
    assert.equal(last.env?.PLATFORM, "${{ github.action_path }}/../../..", "the platform is three folders above the action");
});

const running = jobs().filter(({ steps }) => steps.some(startsAProgram));

test("the workflows have jobs that run commands: finding none would mean that this test reads nothing", () => {
    assert.ok(running.length > 10, `${running.length} jobs run a command`);
    assert.ok(running.some(({ where }) => where.startsWith(JUDGES_THE_MACHINE)), `${JUDGES_THE_MACHINE} is not there any more: take its exception away`);
});

for (const { where, steps } of running) {
    if (where.startsWith(JUDGES_THE_MACHINE)) continue;
    test(`${where} closes the PATH before its first command`, () => {
        const first = steps.findIndex(startsAProgram);
        const closes = steps.findIndex((step) => step.uses === MISE);
        assert.ok(closes !== -1 && closes < first, `${where}: step ${first + 1} (${steps[first]!.name ?? steps[first]!.run ?? steps[first]!.uses}) starts a program with the PATH of the machine, which holds what one runner has and another has not. Put \`uses: ${MISE}\` before it`);
    });
}

test("the image of a job on the runner of an organization installs the packages of the list, by reading the list", () => {
    const defaults = parse(readFileSync(join(root, "runner-node/roles/runner_node/defaults/main.yml"), "utf8")) as { runner_node_image_packages: unknown };
    // One source: the role has no list of its own. Ansible reads the file where `ansible-pull` checked the repository out.
    assert.equal(defaults.runner_node_image_packages, "{{ (lookup('ansible.builtin.file', playbook_dir ~ '/../lib/of-the-machine.json') | from_json).packages | map(attribute='package') | list }}");
    // What that line reads is there, and is the shape that the line asks for.
    const packages = ofTheMachine(join(root, "runner-node", "../lib/of-the-machine.json")).packages.map((each) => each.package);
    assert.ok(packages.length > 10 && packages.every((name) => /^[a-z0-9][a-z0-9+.-]+$/.test(name)), packages.join(" "));
    // And the build installs exactly that variable.
    const build = readFileSync(join(root, "runner-node/roles/runner_node/templates/build-image.sh.j2"), "utf8");
    assert.match(build, /^packages=\{\{ runner_node_image_packages \| join\(' '\) \| quote \}\}$/m);
    assert.match(build, /apt-get install --yes --quiet --no-install-recommends \$PACKAGES$/m);
    assert.equal([...build.matchAll(/apt-get install/g)].length, 1, "the build installs packages in one place");
});
