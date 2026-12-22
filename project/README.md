# What every project inherits

A project says only what is different. Its `mise.toml` starts like this, and it needs `mise` 2026.12.5 or newer:

```toml
min_version = "2026.12.5"
include = [
  "git::https://github.com/cocreiamo/platform.git//project/mise.toml?ref=<commit>", # <version>
]

[settings]
experimental = true
lockfile = true
lockfile_platforms = ["linux-x64", "macos-arm64"]

[task_config]
includes = [
  "mise-tasks",
  "git::https://github.com/cocreiamo/platform.git//project/tasks?ref=<commit>", # <version>
]
```

With this and the six lines of `verify-project.yml` in its `ci.yml` (its permissions include `security-events: write`), it has:

| Command | What it does | The project |
| --- | --- | --- |
| `mise run setup` | Prepares a fresh clone: the dependencies and the git hooks | |
| `mise run update` | Refreshes the dependencies after a pull | replaces it when they are not in its root |
| `mise run dev` | Starts it on your computer | defines it |
| `mise run check` | Secrets in any commit, workflows, locked tools, and every `check:<name>` of the project. It also runs before a push | adds `check:<name>` |
| `mise run build` | What will be published | defines it |
| `mise run test` | The tests | defines it |
| `mise run copybara <workflow>` | Copies the code of another repository here, at the version that `copy.bara.sky` pins | writes `copy.bara.sky` |
| `mise run ci` | Those of the above that exist, in this order, as a pull request does | |

The names are those of [Scripts to Rule Them All](https://github.com/github/scripts-to-rule-them-all). To replace an
inherited command, define one with the same name. A command with logic is a TypeScript file in `mise-tasks/`.

- **Tools** are locked in `mise.lock`, its own and those inherited from here: each version with the address and the
  checksum of its download, for Linux and macOS, so a download that changes no longer installs. `mise lock` writes it
  (commit `.mise/locks` with it), and `check:tools` fails when it is missing or behind `mise.toml`.
- **Commit messages** follow [Conventional Commits](https://www.conventionalcommits.org): `fix: show the phone number on small screens`.
- **OpenSSF Scorecard** measures a public project every week and on main, and publishes the result on
  [scorecard.dev](https://scorecard.dev) and in the Security tab. Its workflow cannot be called from here, so a project
  keeps a copy of [`.github/workflows/scorecard.yml`](../.github/workflows/scorecard.yml), which cocreiamo/template brings.
- **Dependency review** fails a pull request of a public project that adds a dependency with a vulnerability of high
  severity or more, or under a licence outside the list in `verify-project.yml`. A licence of others that a project
  must accept by a recorded decision, such as the GPL of a theme, goes in its input `also-allow-licenses`.
- **CodeQL** reads the code of a public project in every pull request and on main, in the languages it finds there
  (none, no job), leaving out what `.copied` lists. Its alerts are in the Security tab, and its check on the pull request.
- **Releases** are made by pushing a `v1.2.3` tag, when the project calls `release-project.yml` (its header shows the
  caller): the GitHub release holds the source and its SBOM, and in a public project a signed build provenance.
- **Pages** are measured with Lighthouse in every pull request when the project has a `lighthouserc.json` with its limits.
- **Dependencies** are updated every week, with the rules in `dependency-updates.json`. A project writes a `renovate.json` only
  to add an exception.
- **The code of others** is copied whole with [Copybara](https://github.com/google/copybara), pinned to a release in
  `copy.bara.sky`, so that it can be read here and changes only when we choose. A `.copied` file lists the copied
  folders, like a `.gitignore`: the secrets and workflows checks skip them, since that code is theirs. Every week a pull
  request proposes the latest release of each copy, for the repositories in
  `cocreiamo/credential-broker/.github/chainguard/propose-new-copies.sts.yaml`.
- **Bazel** builds a project that has a `MODULE.bazel`. In CI, `verify-project.yml` starts
  [bazel-remote](https://github.com/buchgr/bazel-remote) in the job, in front of the space of the repository in the shared
  build cache, and appends to `~/.bazelrc` the settings of `bazelSettings` in `use-shared-build-cache/build-cache.ts`:
  results come from the cache, every download is asked of the cache first by its checksum
  ([Remote Asset API](https://github.com/bazelbuild/remote-apis/blob/main/build/bazel/remote/asset/v1/remote_asset.proto)),
  with the internet as fallback, and `--lockfile_mode=error`. So a project commits its `MODULE.bazel.lock`, refreshed
  by `bazel mod deps --lockfile_mode=update`; its `.bazelversion`, with the checksum of that Bazel in `.bazeliskrc`
  (`BAZELISK_VERIFY_SHA256`); and its tools as Bazel downloads pinned by sha256, never what the machine happens to have.
  Its `.bazelrc` holds only what is its own. A job that is not `verify` gets the same with the action
  `use-shared-build-cache` (see `ci.yml` here, job `use-the-cache`), which `use-shared-build-cache/bazel-project` proves.
  A person's computer reads the same space, never writes it, and keeps no key: once per project, `mise run
  build-cache:connect` signs the person in to Cloudflare Access (with Google, for 24 hours; run it again when the
  session ends), writes a credential helper that hands Bazel the token of that session, and writes the config
  `build-cache-<repository>` in `~/.bazelrc`. Bazel then reads `https://build-cache.cocreiamo.com/<repository id>`, the
  Worker `serve-build-cache/`, Bazel's HTTP cache on the bucket, read only. Without a session Bazel misses the cache
  and builds by itself. Downloads come from the internet there, as the Remote Asset API is not served to people: the
  repository cache of the computer keeps them. The project's `.bazelrc` names the config
  (`common --config=build-cache-<repository>`) and defines it with a flag that changes nothing, so that CI and a computer
  not connected run as before.
