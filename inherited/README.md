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
| `mise run tool <folder> <program>` | Writes the path of a program that another repository of commands locks: see [the tools](tools.md), "A repository that offers commands to others" | |
| `mise run workers <kind>` | Writes how many workers of a kind of work fit this machine: see [elastic](elastic.md) | calls it where it would write a number |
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

## What comes with the commands

Each rule has its page beside the file that holds it. A change to a rule changes its page, and not this one.

| Page | What it says |
| --- | --- |
| [The shape](shape.md) | What `check:shape` holds in every repository: its files, the one release of the platform in two places, no `.claude/`, no workflow of its own that is not declared, the platforms that the tools are locked for |
| [Hermetic](hermetic.md) | Nothing is installed without a lock: what `check:shape` refuses, PHP, rsync and Composer, and what it does not see |
| [Elastic](elastic.md) | No fixed number of workers: `mise run workers`, the formula, the costs, and what `check:shape` refuses |
| [The tools](tools.md) | The lock of a project and `check:tools`, the tools that the commands bring, and a repository that offers commands to others |
| [`ci` and the merge queue](ci.md) | The order of `mise run ci`, where a change is verified, and how a change of `resources.yaml` is planned and applied |
| [Dependency updates](dependency-updates.md) | What Renovate proposes, a few repositories at a time, and how a release of the platform reaches a repository |
| [The shared build cache](../cache/README.md) | For a project that builds with Bazel: in a job, and on a person's computer |

The rest, in a few lines each:

- **Licences**: `check:licences` runs [`reuse lint`](https://reuse.software): every file has a licence, by a comment
  in it or by `REUSE.toml`. reuse is a tool of the platform, so a project names neither it nor Python. It reads the
  encoding of a file with charset-normalizer, which is locked with it, and not with libmagic, a library of the
  machine that a small runner has not: the check gives the same answer on every machine.
- **Commit messages** follow [Conventional Commits](https://www.conventionalcommits.org): `fix: show the phone number on small screens`.
- **A fix brings its test.** A pull request with a commit named `fix` adds or changes a file of tests: one whose
  name says so (`cart.test.ts`, `cart_test.go`, `test_cart.py`, `CartTest.php`) or that is in `tests/`, `test/`,
  `__tests__/` or `acceptance/`. When no test can be written, a commit of the pull request says why, on a line of its
  own: `No-test: the digest is a value that only a run proves`. `check:tested` refuses the pull request otherwise,
  before the push and in the merge queue, where each pull request is asked for itself. Any other kind of commit is
  not asked. It proves that a test changed, not that the test would have failed: [`tested.ts`](tested.ts).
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
- **The code of others** is copied whole with [Copybara](https://github.com/google/copybara), pinned to a release in
  `copy.bara.sky`, so that it can be read here and changes only when we choose. A `.copied` file lists the copied
  folders, like a `.gitignore`: the secrets and workflows checks skip them, since that code is theirs. Every week a pull
  request proposes the latest release of each copy, for the repositories in
  `cocreiamo/organization/.github/chainguard/update-copies.sts.yaml`.
