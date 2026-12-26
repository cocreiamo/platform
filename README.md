# Platform

What every Cocreiamo project gets without writing it: the commands of a project and the workflows that verify,
release and publish it. A project says only what is different.

Public so that it can be read, and so that the workflows can be called from any of our repositories. It is made for
our own projects: nothing here is promised to others.

## What a project gets

| A repository that | Gets it from |
|---|---|
| wants the same commands as the others: `mise run setup`, `check`, `build`, `test`, `ci` | [`inherited/`](inherited/README.md), which its `mise.toml` includes |
| wants every pull request verified, and what is on `main` put online | [`lifecycle.yml`](.github/workflows/lifecycle.yml), the one workflow it calls |
| must keep the shape that `cocreiamo/template` gave it, with no workflow or command that is only its own way, no install without a lock, and no fixed number of workers | `check:shape`, which `mise run check` runs: the rules are in [`inherited/shape.ts`](inherited/shape.ts), [`inherited/hermetic.ts`](inherited/hermetic.ts) and [`inherited/elastic.ts`](inherited/elastic.ts) |
| runs on a small machine and on a large one, and uses what each has | `mise run workers <kind>` in place of a number: [`inherited/elastic.md`](inherited/elastic.md) |
| wants every file to have a licence | nothing more: `check:licences` is inherited, with its `reuse` |
| is a static site, or the theme of a WordPress | `publish:` in its `resources.yaml`. A site is then asked which commit it serves; [`publish/README.md`](publish/README.md) says how to go back after a wrong publish |
| needs a domain and its DNS records | `domain:` in its `resources.yaml`. The merge queue plans the change, and main applies that plan or nothing. The pull request shows a plan to read when it has the label `plan` |
| takes a record away, or changes one so that it must be made again | `destroys: [domain.<record>]` in its `resources.yaml`, for that change alone: the plan that is refused says the word to write |
| is a WordPress to back up every night | `hosting:` and `back-up:` in its `resources.yaml` ([runbook](back-up/wordpress/runbook.md)) |
| serves its Tag Manager from its own domain | `tag-manager: {}` in its `resources.yaml` |
| releases by pushing a `v1.2.3` tag | nothing more: `lifecycle.yml` sees the tag ([`release/README.md`](release/README.md)) |
| needs its dependencies updated, a few repositories at a time, and each release of the platform in its turn | nothing more: `update-dependencies.yml` runs here, with the rules in `inherited/dependency-updates.json` ([`update/README.md`](update/README.md)) |
| builds with Bazel | the shared build cache: `cache/` in CI, `services/build-cache/` for people ([`cache/README.md`](cache/README.md)) |
| copies the code of others | nothing more: `update-copies.yml` runs here |
| follows a breaking release | nothing more: the update of the dependencies runs the migration. By hand, when that failed: [`migrate/README.md`](migrate/README.md) |
| is private, in an organization with a runner of its own | nothing more: every job runs there, and no repository chooses. [`lifecycle/README.md`](lifecycle/README.md) says where a job runs and what that runner is given |

`lifecycle.yml` reads the event and `resources.yaml`, and starts the workflow of each verb that they ask for:
`verify.yml`, `release.yml`, `provide.yml`, `publish.yml`, `publish-tag-manager.yml`, `back-up.yml`, `restore.yml`.
The others publish the services that all the projects share (`publish-vitals.yml`, `publish-status.yml`,
`publish-build-cache.yml`, `publish-github-credential-broker.yml`) and say who may see the vitals of which site
(`share-vitals.yml`).

Two things are asked of a person, each in a browser and neither at a computer: the container configuration
of a Tag Manager, entered in the Secrets Store of the Cloudflare account under the name that the failed publish
gives; and, when a component of `provide/components` gets another name here, a run by hand of each repository's
lifecycle workflow with `do: move-state`, which [`provide.yml`](.github/workflows/provide.yml) explains.

The services are built and published from here, at a release: `cocreiamo/organization` calls their workflows, and
gives what this repository must not hold because it is public. The status page watches the sites listed in the
`status.yaml` of the caller, one line each (`rossi: https://rossi.example/`); `mise run build` proves at every pull
request that the page and its checker can still be built, with the example in `services/status/sites.example.yaml`.

## Where things are

Each folder is named after what it does for a project, and holds its commands (`tasks.toml`), its logic, its tests
and its page: what is said of one folder is said there, and this file only points to it.

| Folder | What it does |
|---|---|
| `verify/`, [`release/`](release/README.md), [`update/`](update/README.md) | Verify a change, release a version of a project or of the platform, propose newer versions of what a project uses or copies and let a release of the platform reach the repositories in turn |
| `provide/`, [`publish/`](publish/README.md), [`back-up/`](back-up/wordpress/runbook.md), [`cache/`](cache/README.md) | Make what `resources.yaml` asks for, put a site or a theme online, store and restore a backup, share the build cache |
| `services/` | What all the projects share and somebody must keep running: `vitals`, `tag-manager`, `status`, `build-cache`, `github-credential-broker`. Who may get which credential is decided in `cocreiamo/organization` |
| `services/status/upstream/` | [UptimeFlare](https://github.com/lyc8503/UptimeFlare) as its authors wrote it, copied at the commit that [`copy.bara.sky`](copy.bara.sky) pins: all of it but their check proxy, which nothing here installs. Never edited here: what we need different goes in `services/status/uptime.config.ts`, or to them as a pull request |
| [`job-image/`](job-image/README.md) | The one image that a job runs in, on any runner: its Dockerfile, the list of its packages with their reasons, and the commands that build, publish and prove it |
| [`runner-node/`](runner-node/README.md) | Prepares one bare-metal machine to run the jobs of private repositories, each in a virtual machine that is destroyed after it. The one folder that is applied on a machine and not by a workflow |
| `claims/` | Asks GitHub every week which claims it gives a job of a called workflow, called directly and two calls deep as a project calls it, and compares them with the recorded ones: the brokers decide on them |
| [`inherited/`](inherited/README.md) | What every repository inherits: the commands, and the rules of `check:shape`, each rule with its page |
| [`lifecycle/`](lifecycle/README.md) | Reads the event and `resources.yaml` for `lifecycle.yml`, and holds the tests of every workflow: where a job runs, and that a job with a credential runs no code of the project |
| [`migrate/`](migrate/README.md) | Moves a repository to a breaking release: the one command that a repository runs from a checkout, not from what it inherits |
| `boundaries/` | `check:boundaries`: a folder imports its own files, `lib/` and `inherited/`, and the few links that [`boundaries/links.ts`](boundaries/links.ts) names with their reasons |
| `lib/` | What two folders share, and nothing that one folder uses alone |

[`inherited/README.md`](inherited/README.md) explains the commands and what comes with them. Each workflow in
[`.github/workflows/`](.github/workflows) starts with a comment that says what it does and who calls it.

## Using it

A new repository starts from `cocreiamo/template`, which already includes `inherited/` and calls `lifecycle.yml`:
the file that calls it has two forms, both at the top of [`lifecycle.yml`](.github/workflows/lifecycle.yml).
The include and the call name a release by its tag, `v1.2.3`, with exactly three numbers:

    uses: cocreiamo/platform/.github/workflows/lifecycle.yml@<version>

    "git::https://github.com/cocreiamo/platform.git//inherited/tasks?ref=<version>",

The first line is in `.github/workflows/lifecycle.yml`, the second in `includes` of `mise.toml`. `check:shape` fails
when they name different releases, or when one names a commit or a branch, and gives the line to write. The commands
run on Node 26 or newer, which a repository names among its own tools; they bring every other tool they need, from
the `mise.lock` of this repository at that release.

A tag, and not a commit, because GitHub signs what the caller wrote: a job of a workflow called by a tag carries the
tag in its claims, and the credential broker of Cloudflare gives a credential to a job that a release called. A tag of this
repository stays where it is: only an administrator creates one, nobody moves or deletes one, and a release cannot be
changed. mise relies on that too: it fetches a release once on a machine, keeps it under the name of the tag, and
does not ask again. This holds for this repository alone. Every action and workflow of others is named by a commit:
`check:workflows` refuses it otherwise, and a repository cannot loosen that check with a `zizmor.yml` of its own.

The update of the dependencies proposes the next release.

## How it is made

- Each capability has its folder, named after what it does, with its commands, its logic, its tests and its page.
  The commands of a folder are declared in its `tasks.toml`, which the root `mise.toml` includes. What two folders
  share is in `lib/`; a folder imports no other folder, and `check:boundaries` holds that.
- The commands are TypeScript, run by Node. No shell scripts. The compiler is strict, and checks every read by an
  index and every optional property (`check:types`); oxlint adds two rules and no other (`check:lint`,
  [`.oxlintrc.json`](.oxlintrc.json)): a promise is awaited, and a `!` that declares a value present is not added.
- A test starts a program through [`lib/run-in-test.ts`](lib/run-in-test.ts) and no other way: the program is asked
  for no colours, is not told that it is in a job, and has no terminal, so it writes the same text everywhere.
- A job that holds a credential runs no code of the project, and a job that runs code of the project holds none. No
  credential of Cloudflare or of GitHub is stored: a job asks a broker for one that ends by itself, and the broker of
  Cloudflare gives it only to a released version of this repository.
- This repository inherits the commands of `inherited/` like the others, from here instead of from a release. Its
  workflows are what it gives to the projects: [`.github/own-workflows`](.github/own-workflows) names each with its reason.

## Working here

    mise run setup    # once, after the clone
    mise run ci       # everything a pull request must pass
    mise tasks        # every command

Releasing the platform is one command, for an administrator: [`release/README.md`](release/README.md).

## Security

How to report a vulnerability: [SECURITY.md](SECURITY.md).

## Licence

Ours: all rights reserved, no licence is granted ([LICENSE](LICENSE)). UptimeFlare keeps its own, the Apache License
2.0; `REUSE.toml` says which file has which, and `LICENSES/` holds the texts.
