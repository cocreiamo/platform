# What every project inherits

A project says only what is different. Its `mise.toml` starts like this, and it needs `mise` 2026.12.5 or newer:

```toml
min_version = "2026.12.5"

[settings]
experimental = true
lockfile = true
lockfile_platforms = ["linux-x64", "macos-arm64"]

[task_config]
includes = [
  "mise-tasks",
  "git::https://github.com/cocreiamo/platform.git//inherited/tasks?ref=<commit>", # <version>
]

[tools]
node = "24"
```

The commands are TypeScript files that Node runs, so Node is a tool of the project: version 24 or newer. It is the
only tool that a project names for them.

With this and its `.github/workflows/lifecycle.yml`, which is the same in every repository and is shown at the top of
[`lifecycle.yml`](../.github/workflows/lifecycle.yml) here, it has:

| Command | What it does | The project |
| --- | --- | --- |
| `mise run setup` | Prepares a fresh clone: the dependencies and the git hooks | |
| `mise run update` | Refreshes the dependencies after a pull: `npm ci` at the root and in each folder of the root that has a `package-lock.json` | replaces it when they are elsewhere |
| `mise run dev` | Starts it on your computer | defines it |
| `mise run check` | Secrets in any commit, workflows, locked tools, the shape of the repository, and every `check:<name>` of the project. It also runs before a push | adds `check:<name>` |
| `mise run build` | What will be published | defines it |
| `mise run test` | The tests | defines it |
| `mise run copybara <workflow>` | Copies the code of another repository here, at the version that `copy.bara.sky` pins | writes `copy.bara.sky` |
| `mise run ci` | Those of the above that exist, in this order, as the merge queue does | |

A repository holds one project at its root, or several, each in a folder of the root, such as `www/` and `site/`. Its
one `mise.toml` stays at the root and says where a command runs: `[tasks.build]` with `dir = "www"`, or `build:www` and
`build:site` with a `build` that depends on `build:*`. What the commands above read by themselves, `package-lock.json`
and `lighthouserc.json`, they look for at the root and in the folders of the root, so a repository says nowhere which
folders are projects.

The names are those of [Scripts to Rule Them All](https://github.com/github/scripts-to-rule-them-all). To replace an
inherited command, define one with the same name. A command with logic is a TypeScript file in `mise-tasks/`.

- **The shape** of a repository is what `cocreiamo/template` gave it, and `check:shape` fails when it is lost, with one
  line for each loss that names the file and says what to do. [`shape.ts`](shape.ts) defines it, here and nowhere else,
  so a release can change it. Every repository has `README.md`, `LICENSE`, `.gitignore`, `REUSE.toml` with the text of
  each licence it names in `LICENSES/`, `mise.toml`, and `.github/workflows/lifecycle.yml`, which starts on a pull
  request and on a push and is the only workflow that calls `lifecycle.yml` here. The release of the platform is
  written in two places, the include above and that call: each names a commit with its version beside it, and
  the two agree. Not on the newest release: a repository may follow an older one for a while. `SECURITY.md` and
  `.github/workflows/scorecard.yml` are those of this repository, to the letter, in every repository, public or
  private: the job of Scorecard skips itself where the repository is private. What a repository writes itself is not
  compared.
- **Tools** of a project are locked in its `mise.lock`: each version with the address and the checksum of its
  download, for Linux and macOS, so a download that changes no longer installs. `mise lock` writes it (commit
  `.mise/locks` with it), and `check:tools` fails when it is missing or behind `mise.toml`, or when the project names
  no Node.
- **The tools of the commands**, such as actionlint, gitleaks and Lighthouse CI, are not tools of the project. They
  are named in the [`mise.toml`](../mise.toml) of this repository and locked in its `mise.lock`. mise fetches the whole
  repository with the commands, at the release that the project follows, and a command installs what it needs from
  that lock the first time it runs ([`lib/tool.ts`](../lib/tool.ts)). So the `mise.lock` of a project holds only its
  own tools, and a release that changes a tool here changes one line of a project: the commit it follows.
- **Commit messages** follow [Conventional Commits](https://www.conventionalcommits.org): `fix: show the phone number on small screens`.
- **A change is verified once** before it reaches main: when it is sent to the merge queue, on the pull request that
  the queue opens from `trunk-merge/*`, on top of what is ahead of it. The pull request of the author starts no job:
  `mise run check` ran before the push, and `mise run ci` is there for the rest. It is the same in every repository,
  public or private.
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
- **Dependencies** are updated every week, with the rules in `dependency-updates.json`. A project writes a `renovate.json` only
  to add an exception.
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
