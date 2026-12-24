// For the steps of a job: .github/actions/mise runs it once, after mise is there. It gives every later step of the
// job the PATH of a command (of-the-machine.ts): the listed programs of the machine, behind what the job itself put
// in front, which is mise and the tools that it installed from a lock. So `jq`, `gh`, `python3`, `docker`, `sudo` and
// `apt-get` of a runner of GitHub are not found by a step, as they are not found on the runner of an organization.
//
// GitHub gives the next steps what a step writes in the file GITHUB_ENV, and puts in front of that PATH the folders
// that an action added (GITHUB_PATH): the folder of mise and those of its tools.
import { hand } from "./inputs.ts";
import { folderOfTheMachine } from "./of-the-machine.ts";
import { task } from "./task.ts";

await task(() => {
    const machine = folderOfTheMachine();
    hand("GITHUB_ENV", { PATH: machine });
    console.log(`From here on a step finds the tools that a lock names, and of the machine only the programs of lib/of-the-machine.json: ${machine}`);
});
