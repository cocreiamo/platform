// Proves, in a real job that runs in the image, that a project is verified there with no tool of the platform
// downloaded: it installs the tools of the project, runs `mise run ci` as verify.yml does, and compares the tools
// that are there before and after. It tells how long each part took. job-image/action.yml calls it.
//
// What a project names in its own mise.toml is installed first, as in every job: those are its tools, and the image
// holds none of them unless the platform uses the same. What `ci` installs after that is a tool of an inherited
// command, which the image must hold: one such tool fails the proof.
//
// Before that it starts what a command leans on of the machine, with no locked tool in its way: the `python3` that a
// command written in Python starts with, and a git that knows what Copybara asks of it (OF_THE_MACHINE). A project whose `ci`
// starts neither would not tell that they are missing.
//
// It cannot tell how long the runner took to pull the image: that happens before the first step. The page of the
// run shows it as the step "Initialize containers".
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { required } from "../lib/inputs.ts";
import { runAndRead } from "../lib/run.ts";
import { Failure, task } from "../lib/task.ts";
import { added, installed, OF_THE_MACHINE } from "./job-image.ts";

await task(async () => {
    const { MISE_DATA_DIR, PROJECT } = required(["MISE_DATA_DIR", "PROJECT"], process.env, "This job is not in the image of a job, which sets MISE_DATA_DIR, or was not told its PROJECT. Missing");
    // As a step of verify.yml starts mise: this command was started without installs, the commands of the project are not.
    const { MISE_TASK_RUN_AUTO_INSTALL: _, ...rest } = process.env;
    const env = { ...rest, MISE_TRUSTED_CONFIG_PATHS: [process.env.MISE_TRUSTED_CONFIG_PATHS, PROJECT].filter(Boolean).join(delimiter), MISE_YES: "1" };
    const timed = async (args: string[]) => {
        const started = Date.now();
        const { status } = await runAndRead("mise", args, { cwd: PROJECT, env });
        if (status !== 0) throw new Failure(`mise ${args.join(" ")} ended with ${status} in the image`);
        return Math.round((Date.now() - started) / 1000);
    };

    // This command runs with the tools of the platform, a Python among them: the programs of the machine are looked
    // for without those, as a project that locks none of them finds them.
    const ofTheMachine = (process.env.PATH ?? "").split(delimiter).filter((folder) => !folder.startsWith(MISE_DATA_DIR)).join(delimiter);
    const scratch = mkdtempSync(join(tmpdir(), "prove-job-image-"));
    for (const { program, args } of OF_THE_MACHINE) {
        const { status } = await runAndRead(program, [...args], { cwd: scratch, env: { PATH: ofTheMachine } }).catch(() => ({ status: 127 }));
        if (status !== 0) throw new Failure(`${program} ${args.join(" ")} ended with ${status} in the image: a command leans on it, and job-image/packages must bring it`);
    }
    rmSync(scratch, { recursive: true });

    const inTheImage = installed(MISE_DATA_DIR);
    const setup = await timed(["install"]);
    const withTheProject = installed(MISE_DATA_DIR);
    const ci = await timed(["run", "ci"]);
    const ofTheProject = added(inTheImage, withTheProject);
    const missing = added(withTheProject, installed(MISE_DATA_DIR));

    const lines = [
        `The tools of the project, installed by this job: ${ofTheProject.length > 0 ? ofTheProject.join(", ") : "none, the image held them all"} (${setup} s)`,
        `mise run ci: ${ci} s`,
        `Installed while ci ran: ${missing.length > 0 ? missing.join(", ") : "nothing"}`,
        "The pull of the image: the step \"Initialize containers\" of this job",
    ];
    console.log(lines.join("\n"));
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.map((line) => `- ${line}`).join("\n")}\n`);
    if (missing.length > 0) throw new Failure(`ci installed ${missing.join(", ")}: a command of the platform asked for a tool that the image does not hold. The image is older than the release that this repository follows, or was built from another mise.lock: publish the image of that release and name its digest`);
});
