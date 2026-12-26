# What every project inherits

A project says only what is different. Its `mise.toml` starts like this, and it needs `mise` 2026.12.5 or newer:

```toml
min_version = "2026.12.5"

[settings]
experimental = true
lockfile = true
lockfile_platforms = ["linux-x64"]

[task_config]
includes = [
  "mise-tasks",
  "git::https://github.com/cocreiamo/platform.git//inherited/tasks?ref=<version>",
]

[tools]
node = "26"
```

The commands are TypeScript files that Node runs, so Node is a tool of the project: version 26 or newer. It is the
only tool that a project names for them.

With this and its `.github/workflows/lifecycle.yml`, whose two forms are shown at the top of
[`lifecycle.yml`](../.github/workflows/lifecycle.yml) here and nowhere else, it has:

| Command | What it does | The project |
| --- | --- | --- |
| `mise run setup` | Prepares a fresh clone: the dependencies and the git hooks | |
| `mise run update` | Refreshes the dependencies after a pull: `npm ci` at the root and in each folder of the root that has a `package-lock.json` | replaces it when they are elsewhere |
| `mise run dev` | Starts it on your computer | defines it |
| `mise run check` | Secrets in any commit, workflows, locked tools, a licence for every file, the shape of the repository, a test with every fix, and every `check:<name>` of the project. It also runs before a push | adds `check:<name>` |
| `mise run build` | What will be published | defines it |
| `mise run test` | The tests | defines it |
| `mise run export-packages <from> <to>` | Copies a folder of packages, such as the `vendor` of Composer, for publishing: a package that git fetched is written as its authors export it, without `.git` and without its tests | calls it in its `build` |
| `mise run copybara <workflow>` | Copies the code of another repository here, at the version that `copy.bara.sky` pins | writes `copy.bara.sky` |
| `mise run tool <folder> <program>` | Writes the path of a program that another repository of commands locks: see "A repository that offers commands to others" below | |
| `mise run workers <kind>` | Writes how many workers of a kind of work fit this machine: see "Elastic" below | calls it where it would write a number |
| `mise run test-output` | Writes the path of a new file, in the temporary folder of the machine, for what one run of the tests writes: a test that fails once and passes at the next run is still named there. Files older than two weeks go | calls it in its `test`: `node --test --test-reporter=spec --test-reporter-destination=stdout --test-reporter=spec --test-reporter-destination=$(mise run test-output)` |
| `mise run ci` | Everything the merge queue asks, those that exist: the inherited checks beside `update`, then the checks of the project, `build`, `test`, and the pages measured last. It stops at the first step that fails | |
| `mise run merge` | Pushes the branch, waits until its pull request shows the commit that was pushed, and only then asks the merge queue for it with the comment `/trunk merge`: a comment written before GitHub shows the push sends the commit before it. It refuses on `main`, with a change that is not committed, and when the branch has no open pull request | |

A repository holds one project at its root, or several, each in a folder of the root, such as `www/` and `site/`. Its
one `mise.toml` stays at the root and says where a command runs: `[tasks.build]` with `dir = "www"`, or `build:www` and
`build:site` with a `build` that depends on `build:*`. What the commands above read by themselves, `package-lock.json`
and `lighthouserc.json`, they look for at the root and in the folders of the root, so a repository says nowhere which
folders are projects.

The names are those of [Scripts to Rule Them All](https://github.com/github/scripts-to-rule-them-all). A command with
logic is a TypeScript file in `mise-tasks/`. A project defines `dev`, `build`, `test` and its own `check:<name>`, and
replaces `update` when its dependencies are elsewhere. It defines no other command that it inherits: `check:shape`
fails on a copy, such as a `check:licences` left in `mise.toml`, and says to take it away.

- **The shape** of a repository is what `cocreiamo/template` gave it, and `check:shape` fails when it is lost, with one
  line for each loss that names the file and says what to do. [`shape.ts`](shape.ts) defines it, here and nowhere else,
  so a release can change it. Every repository has `README.md`, `LICENSE`, `.gitignore`, `REUSE.toml` with the text of
  each licence it names in `LICENSES/`, `mise.toml`, and `.github/workflows/lifecycle.yml`, which starts on a pull
  request and on a push and is the only workflow that calls `lifecycle.yml` here, from a job named `lifecycle`: the
  check that a repository requires, `lifecycle / verify / Verify`, takes its first word from it. The release of the platform is
  written in two places, the include above and that call: each names the tag of the release, and
  the two agree. Not on the newest release: a repository may follow an older one for a while. `SECURITY.md` and
  `.github/workflows/scorecard.yml` are those of this repository, to the letter, in every repository, public or
  private: the job of Scorecard skips itself where the repository is private. What a repository writes itself is not
  compared.
- **Workflows**: `.github/workflows/` holds `lifecycle.yml` and `scorecard.yml`, and no other file. What a project
  verifies, builds or publishes is a command that `lifecycle.yml` runs. A repository that needs a workflow of its own
  all the same names it in `.github/own-workflows`, one on a line with the reason, and `check:shape` fails on a file
  that is not named there, and on a line that names a file no longer there:

      # .github/own-workflows
      catalogs.yml: the catalogs are verified against the schema of their standard

- **Hermetic**: the same commit installs the same files tomorrow, so nothing is installed without a lock. `check:shape`
  reads the workflows, the actions (`action.yml`), `mise.toml` and the folders of the commands, line by line, and fails
  on `pip install` without `--require-hashes`, `apt install`, `npm install` (not `npm ci`), `npx` of a package that no
  `package-lock.json` names, `uvx` and `pipx run`, a download piped to a shell, and a container image that is not named
  by its digest (an action or a called workflow of others that is not named by a commit is refused by zizmor, in
  `check:workflows`, with the configuration in [`zizmor.yml`](zizmor.yml) and none of the repository's own; the
  platform alone is named by the tag of a release, and `check:shape` refuses it at a branch). Each line of the failure names the file, the line and what to write instead; mostly, a tool in
  `[tools]` and `mise lock`. It skips what `.copied` lists.
  - **PHP and rsync** are on every machine in a version of its own, so a line that starts `php` or `rsync` fails until
    the program is a tool of the repository: `"conda:php" = "<version>"`, `"conda:rsync" = "<version>"`. These are the
    builds of [conda-forge](https://conda-forge.org), and `mise.lock` holds the checksum of every package that each
    is made of.
  - **Composer** has four rules. `composer install`, `update` and `require` fail with the composer of the machine: the
    tool is `"github:composer/composer" = { version = "<version>", bin = "composer" }`, and it runs on `conda:php`.
    `composer install` fails where a `composer.json` has no `composer.lock` beside it. It fails where `composer.json`
    does not say `"config": { "preferred-install": "source" }`: Composer checks an archive only when `composer.lock`
    has a checksum for it, GitHub publishes none, and Composer has no setting that refuses such a package. From the
    source, git fetches each package at the commit that `composer.lock` names, and a commit is named by the hash of
    its files, so other files do not install. A package of `composer.lock` with neither a commit of git nor a checksum
    fails too. The folder of a package then holds its `.git` and the files that its authors keep out of the archive,
    such as its tests, and none of that goes online: the build copies `vendor` with `mise run export-packages vendor
    <folder>`, which writes each package as `git archive` exports its commit, so what is published is what the
    archive would hold. And `composer install` is written `COMPOSER_ROOT_VERSION=1.0.0 composer install`: without it
    Composer writes the commit and the branch of the repository in `vendor/composer/installed.php`, and two commits
    never build the same files.
  - **What it does not see.** It reads lines, not programs: a command split over two lines; what a program that a
    command starts installs (a `package.json` script, a Dockerfile, a compose file, a shell script outside the folders
    of the commands); a name that only the run knows (`npx $TOOL`, `image: ${{ … }}`); a program named by its path
    (`/usr/bin/rsync`); `docker run` and `docker pull`; other installers (`go install`, `cargo install`, `gem install`,
    `brew`); and the programs that packages start while `npm ci` installs them, which `--ignore-scripts` stops and
    some builds need. Of the programs of the machine it knows `php`, `rsync` and `composer`, and no other: `git`,
    which fetches the packages of Composer and is trusted to check and to export them, `tar`, which unpacks what git
    exports, `ssh`, `curl`, `unzip`, the shell and whatever else a command starts are those of the machine. It does
    not see a library of the machine that a locked tool opens while it runs, as reuse did with libmagic. It does
    not see what Composer runs while it installs
    (the plugins and the scripts of a `composer.json`). A build of conda-forge comes with a checksum and no proof of
    who built it. It stops a mistake, not somebody who wants to go round it. A line that it refuses wrongly is
    rewritten, and the rule is corrected here: there is no way to silence it.
- **Elastic**: the same command runs on a machine with 4 GB and on one with 16 GB. It starts as many workers as the
  machine has room for, and no command has the number written in it. A command says what one worker costs: CPUs,
  MiB of memory, and the most that are of use. One formula gives the number, in [`lib/machine.ts`](../lib/machine.ts):

      workers = max(1, min(cost.max, floor(cpus ÷ cost.cpu), floor((memory − reserve) ÷ cost.memory)))

  - **The machine.** `cpus` is the CPUs that the process may use, with the quota of its group: Node counts them
    ([`os.availableParallelism()`](https://nodejs.org/api/os.html#osavailableparallelism)). `memory` is
    `MemAvailable` of `/proc/meminfo`, in MiB, and no more than the limit of the group of the process (`memory.max`).
    `reserve` is 512 MiB and a tenth of `memory`.
  - **No room for one worker** ends the command at once, with one line: what the machine has, what one worker needs.
    The other way to learn it is the kernel that kills the job half way.
  - **The costs** of the kinds that the platform knows are in one table, [`lib/costs.ts`](../lib/costs.ts), each with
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
    CodeQL action, Go, Bazel, `-parallelism` of OpenTofu, `npm ci`, Composer and `mise install`. `lib/costs.ts` gives
    the reason for each, and `mise run workers codeql` answers with it.
  - **`check:shape` refuses a fixed number** above 1 in a workflow, an action, `mise.toml` or a command, and says
    what to write: [`elastic.ts`](elastic.ts). It knows `--jobs`, `--test-concurrency`, `--maxWorkers`,
    `--max-workers`, `--workers`, `--processes`, `--threads`, `-j` of make, Ninja, Bazel and mise, and the variables
    `MISE_JOBS` and `GOMAXPROCS`. 1 is accepted: one at a time fits every machine. It does not see a number in an
    input of an action (`threads: 4`), in a file of settings of a tool, or behind a flag that it does not know.
  - **What it does not do yet.** Two commands that run side by side each take the whole machine: nothing divides it
    between them.
- **Tools** of a project are locked in its `mise.lock`: each version with the address and the checksum of its
  download, so a download that changes no longer installs. `mise lock` writes it (commit `.mise/locks` with it), and
  `check:tools` fails when it is missing or behind `mise.toml`, or when the project names no Node.
- **The platforms** that the tools are locked for are declared once, in
  [`lib/lock-platforms.ts`](../lib/lock-platforms.ts): Linux (`linux-x64`), which is what the runners of GitHub and
  our computers are. A tool is not locked for macOS or Windows, and nothing here is tried on them. A plain `mise lock`
  reads the platforms in the `mise.toml` beside it, so every repository has the line `lockfile_platforms =
  ["linux-x64"]`, and `check:shape` fails when it says anything else. To add a platform, add it to that file and
  release: the migration writes the line in each repository and locks again.
- **Licences**: `check:licences` runs [`reuse lint`](https://reuse.software): every file has a licence, by a comment
  in it or by `REUSE.toml`. reuse is a tool of the platform, so a project names neither it nor Python. It reads the
  encoding of a file with charset-normalizer, which is locked with it, and not with libmagic, a library of the
  machine that a small runner has not: the check gives the same answer on every machine.
- **The tools of the commands**, such as actionlint, gitleaks, reuse and Lighthouse CI, are not tools of the project. They
  are named in the [`mise.toml`](../mise.toml) of this repository and locked in its `mise.lock`. mise fetches the whole
  repository with the commands, at the release that the project follows, and a command installs what it needs from
  that lock the first time it runs ([`lib/tool.ts`](../lib/tool.ts)). So the `mise.lock` of a project holds only its
  own tools, and a release that changes a tool here changes only the release that a project names. A tool made
  of packages, from npm or from PyPI, is locked whole: `mise.lock` holds the digest of a file in `.mise/locks/` that
  names every package with its hash, and neither mise nor uv installs a file whose hash is another.
  The commands that publish and back up a WordPress site copy with the rsync of this repository, `conda:rsync`. They
  reach the hosting with the `ssh` of the runner, and what they start there (`php -l`, `wp`, `mysqldump`) is of the
  hosting: no lock here names those.
- **A repository that offers commands to others** does it as this one does: another repository includes its folder
  of commands at a commit, with the release after it, below the include of the platform:

      "git::https://github.com/cocreiamo/<repository>.git//<folder>?ref=<commit>", # <version>

  mise fetches that whole repository with the commands, so its `mise.toml` and its `mise.lock` are beside them. Its
  commands cannot read [`lib/tool.ts`](../lib/tool.ts) here, so each asks the inherited command `tool` for a program,
  with the folder that it was fetched in:

      mise run tool <folder> <program> [<tool>]

  The command writes the path of the program and nothing else. The program is the one that the `mise.toml` in
  `<folder>` names, at the version of the `mise.lock` beside it, installed from that lock the first time, with its
  checksum. `<tool>` is the name that brings the program when the two differ: `pdftotext` comes from `conda:poppler`.
  So the tools of those commands are locked once, in the repository that offers them, and the repository that runs
  them names none. A command written in Python is started by the `python3` of the computer and asks for its real
  Python this way.
- **Commit messages** follow [Conventional Commits](https://www.conventionalcommits.org): `fix: show the phone number on small screens`.
- **A fix brings its test.** A pull request with a commit named `fix` adds or changes a file of tests: one whose
  name says so (`cart.test.ts`, `cart_test.go`, `test_cart.py`, `CartTest.php`) or that is in `tests/`, `test/`,
  `__tests__/` or `acceptance/`. When no test can be written, a commit of the pull request says why, on a line of its
  own: `No-test: the digest is a value that only a run proves`. `check:tested` refuses the pull request otherwise,
  before the push and in the merge queue, where each pull request is asked for itself. Any other kind of commit is
  not asked. It proves that a test changed, not that the test would have failed: [`tested.ts`](tested.ts).
- **`ci` gives the cheapest answer first.** The inherited checks read the files and the history of the repository, and
  no package, so they start at once, beside `update`. A `check:<name>` of the project may need its packages: those
  run after `update`, then `build`, then `test`. The pages are measured last and alone. Each step is shown as one
  block; when a step fails, the others are stopped and its block is the last one. `mise run check` is as it was:
  every check, before a push. [`ci.ts`](ci.ts) holds the order.
- **A change is verified once** before it reaches main: when it is sent to the merge queue, on the pull request that
  the queue opens from `trunk-merge/*`, on top of what is ahead of it. The pull request of the author is not verified:
  `mise run check` ran before the push, and `mise run ci` is there for the rest. No job starts there, and no
  machine: every check is reported as skipped. It is the same in every repository, public or private. Main does not
  verify it again: the queue merges the very tree that it verified. On main the job
  runs `mise run ci build`, which is `update` and `build` alone, and only where `resources.yaml` publishes what
  `build` writes; elsewhere it is skipped, and its check is reported all the same. This rests on one thing: nothing
  reaches main but through the queue. The rules of the organization refuse any other way, and the platform does not
  take their word for it: it asks GitHub who merged, and a push to main that the queue did not make is verified
  there, whole, as before.
- **A change of `resources.yaml` is planned by the merge queue, and main applies that plan or nothing.** The queue
  plans main with the change, which is what reaches main. A plan that fails there keeps the change out where the
  queue waits for the check `lifecycle / provide / Provide`; where it does not, main finds no plan and applies
  nothing. To read the plan before asking for the merge, put the label `plan` on the pull request:

      gh pr edit <number> --add-label plan

  One small job then runs on that pull request, Read, which runs no code of the project, and when the change touches
  `resources.yaml` it starts the plan, shown as a comment there.
  GitHub reads the labels when a pull request is opened, pushed to or opened again, so put the label before the last
  push; a label put after it is read at the next push, or with `gh pr close <number>` and `gh pr reopen <number>`.
  A repository that never had the label makes it first, once: `gh label create plan`. The update that moves the
  release of the platform shows its plan with no label: its branch, `renovate/platform`, asks for it. A change of
  `resources.yaml` that reached main with no plan of the queue is not applied, and the job Provide fails there.
  [`provide.yml`](../.github/workflows/provide.yml) says what to do then, and what happens when the queue tests
  several pull requests together.
- **OpenSSF Scorecard** measures a public project every week and on main, and publishes the result on
  [scorecard.dev](https://scorecard.dev) and in the Security tab. Its workflow cannot be called from here, so a project
  keeps a copy of [`.github/workflows/scorecard.yml`](../.github/workflows/scorecard.yml), which cocreiamo/template brings.
- **Dependency review** fails a pull request of a public project that adds a dependency with a vulnerability of high
  severity or more, or under a licence outside the list in `verify.yml`. A licence of others that a project
  must accept by a recorded decision, such as the GPL of a theme, goes in `verify: { also-allow-licenses: [...] }` of
  its `resources.yaml`.
- **CodeQL** reads the code of a public project in every pull request and on main, in the languages it finds there
  (none, no job), leaving out what `.copied` lists. Its alerts are in the Security tab, and its check on the pull request.
- **Releases** are made by pushing a `v1.2.3` tag: the GitHub release holds the source and its SBOM, and in a public project a signed build provenance.
- **Pages** are measured with Lighthouse in every pull request when a project has a `lighthouserc.json` with its limits,
  at the root or in its folder: the pages are those of `_site` beside it.
- **Dependencies** are updated every few hours, in no more than five repositories at once, with the rules in `dependency-updates.json`. A project writes a `renovate.json` only
  to add an exception. Each update asks the merge queue for itself, with the comment `/trunk merge` on its pull
  request, as a person would: a repository needs no label and no setting for it. The queue verifies the update and
  merges it; one that fails there stays open for a person to read. The rules move the include of the commands of the platform, and its call, to the tag of a newer
  release. That update comes to a repository in its turn: one repository of each kind takes a release first, and the
  others, five at a time, when it is green there (the README of the platform, "Working here", says how). The include of the commands of any other repository of ours is named by a commit, and moves to the commit of a newer release:

      "git::https://github.com/cocreiamo/<repository>.git//<folder>?ref=<commit>", # <version>

  A repository that offers commands publishes releases for this, `v1.2.3` tags, as every repository here can. An
  include with no version after the commit is not read, and stays where it is.
  Node comes in one pull request, named Node.js, in every place of a repository that names it: `mise.toml` with its
  lock, an image of Node, and `@types/node`. No rule holds its major.
  Nothing is proposed in `.github/workflows/scorecard.yml`, which is the file of this repository to the letter: it
  is updated here.
- **The code of others** is copied whole with [Copybara](https://github.com/google/copybara), pinned to a release in
  `copy.bara.sky`, so that it can be read here and changes only when we choose. A `.copied` file lists the copied
  folders, like a `.gitignore`: the secrets and workflows checks skip them, since that code is theirs. Every week a pull
  request proposes the latest release of each copy, for the repositories in
  `cocreiamo/organization/.github/chainguard/update-copies.sts.yaml`.
- **Bazel** builds a project that has a `MODULE.bazel`. In CI, `verify.yml` starts
  [bazel-remote](https://github.com/buchgr/bazel-remote) in the job, in front of the space of the repository in the shared
  build cache, and appends to `~/.bazelrc` the settings of `bazelSettings` in `cache/build-cache.ts`:
  results come from the cache, every download is asked of the cache first by its checksum
  ([Remote Asset API](https://github.com/bazelbuild/remote-apis/blob/main/build/bazel/remote/asset/v1/remote_asset.proto)),
  with the internet as fallback, and `--lockfile_mode=error`. So a project commits its `MODULE.bazel.lock`, refreshed
  by `bazel mod deps --lockfile_mode=update`; its `.bazelversion`, with the checksum of that Bazel in `.bazeliskrc`
  (`BAZELISK_VERIFY_SHA256`); and its tools as Bazel downloads pinned by sha256, never what the machine happens to have.
  Its `.bazelrc` holds only what is its own. A job that is not `verify` gets the same with the action
  `cache/` (see `platform-ci.yml` here, job `use-the-cache`), which `cache/bazel-project` proves.
  A person's computer reads the same space, never writes it, and keeps no key: once per project, `mise run
  build-cache:connect` signs the person in to Cloudflare Access (with Google, for 24 hours; run it again when the
  session ends), writes a credential helper that hands Bazel the token of that session, and writes the config
  `build-cache-<repository>` in `~/.bazelrc`. Bazel then reads `https://cache.cocreiamo.com/bazel/<repository id>`, the
  Worker `services/build-cache/`, Bazel's HTTP cache on the bucket, read only. Without a session Bazel misses the cache
  and builds by itself. Downloads come from the internet there, as the Remote Asset API is not served to people: the
  repository cache of the computer keeps them. The project's `.bazelrc` names the config
  (`common --config=build-cache-<repository>`) and defines it with a flag that changes nothing, so that CI and a computer
  not connected run as before.
