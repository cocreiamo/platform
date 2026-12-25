# Elastic: no fixed number of workers

A rule of `check:shape`, in [`elastic.ts`](elastic.ts), and the command `mise run workers` that gives the number. Part of [what every project inherits](README.md).

**Elastic**: the same command runs on a machine with 4 GB and on one with 16 GB. It starts as many workers as the
machine has room for, and no command has the number written in it. A command says what one worker costs: CPUs,
MiB of memory, and the most that are of use. One formula gives the number, in [`machine.ts`](machine.ts):

    workers = max(1, min(cost.max, floor(cpus ÷ cost.cpu), floor((memory − reserve) ÷ cost.memory)))

- **The machine.** `cpus` is the CPUs that the process may use, with the quota of its group: Node counts them
  ([`os.availableParallelism()`](https://nodejs.org/api/os.html#osavailableparallelism)). `memory` is
  `MemAvailable` of `/proc/meminfo`, in MiB, and no more than the limit of the group of the process (`memory.max`).
  `reserve` is 512 MiB and a tenth of `memory`.
- **No room for one worker** ends the command at once, with one line: what the machine has, what one worker needs.
  The other way to learn it is the kernel that kills the job half way.
- **The costs** of the kinds that the platform knows are in one table, [`costs.ts`](costs.ts), each with
  its reason: `check`, `node-test`, `php-test`, `tofu`, `measure-pages`. They are first estimates, not measures. A
  measured number replaces a guess in that file.
- **A project asks** where it would write a number. The command writes the number and nothing else:

      node --test --test-concurrency=$(mise run workers node-test) 'tests/*.test.ts'
      mise run --jobs $(mise run workers --cpu 1 --memory 800 --max 4) 'build:*'

  The first names a kind of the table. The second gives the cost of a kind of its own.
- **A command that declares nothing** gets one worker, which is taken to need 4 GiB: `mise run workers` with no
  word answers 1. It runs, and never beside itself. On a machine with less than 4 GiB for work, which is less than
  5120 MiB free, it still answers 1, with a warning. It never fails: nothing knows what that command needs.
- **To pretend a machine**, set `MACHINE` to its CPUs and its MiB of free memory: `MACHINE=4x3500 mise run ci` runs
  on a large computer as on our small machine for a job.
- **What asks already**: `mise run check` runs the checks side by side (mise alone starts 8 on every machine), and
  `measure-pages` asks for room for its one Chrome.
- **What is left to the tool**, because it reads the machine itself or its number is not about the machine: the
  CodeQL action, Go, Bazel, `-parallelism` of OpenTofu, `npm ci`, Composer and `mise install`. `costs.ts` gives
  the reason for each, and `mise run workers codeql` answers with it.
- **`check:shape` refuses a fixed number** above 1 in a workflow, an action, `mise.toml` or a command, and says
  what to write: [`elastic.ts`](elastic.ts). It knows `--jobs`, `--test-concurrency`, `--maxWorkers`,
  `--max-workers`, `--workers`, `--processes`, `--threads`, `-j` of make, Ninja, Bazel and mise, and the variables
  `MISE_JOBS` and `GOMAXPROCS`. 1 is accepted: one at a time fits every machine. It does not see a number in an
  input of an action (`threads: 4`), in a file of settings of a tool, or behind a flag that it does not know.
- **What it does not do yet.** Two commands that run side by side each take the whole machine: nothing divides it
  between them.
