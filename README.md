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
| runs on a small machine and on a large one, and uses what each has | `mise run workers <kind>` in place of a number: [`inherited/README.md`](inherited/README.md), "Elastic" |
| wants every file to have a licence | nothing more: `check:licences` is inherited, with its `reuse` |
| is a static site, or the theme of a WordPress | `publish:` in its `resources.yaml`. A site is then asked which commit it serves |
| needs a domain and its DNS records | `domain:` in its `resources.yaml` |
| is a WordPress to back up every night | `hosting:` and `back-up:` in its `resources.yaml` ([runbook](back-up/wordpress/runbook.md)) |
| serves its Tag Manager from its own domain | `tag-manager: {}` in its `resources.yaml` |
| releases by pushing a `v1.2.3` tag | nothing more: `lifecycle.yml` sees the tag |
| needs its dependencies updated every week | nothing more: `update-dependencies.yml` runs here, with the rules in `inherited/dependency-updates.json` |
| builds with Bazel | the shared build cache: `cache/` in CI, `services/build-cache/` for people |
| copies the code of others, or is a fork | `update-copies.yml`, `update-forks.yml`, which run here |
| releases only what was tested | `promote.yml` |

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

Each folder is named after what it does for a project, and holds its command, its logic and its tests.

| Folder | What it does |
|---|---|
| `verify/`, `release/`, `update/`, `promote/` | Verify a change, release a version, propose newer versions of what a project uses or copies, move `main-green` to a tested commit |
| `provide/`, `publish/`, `back-up/`, `cache/` | Make what `resources.yaml` asks for, put a site or a theme online, store and restore a backup, share the build cache |
| `services/` | What all the projects share and somebody must keep running: `vitals`, `tag-manager`, `status`, `build-cache`, `github-credential-broker`. Who may get which credential is decided in `cocreiamo/organization` |
| `services/status/upstream/` | [UptimeFlare](https://github.com/lyc8503/UptimeFlare) as its authors wrote it, copied at the commit that [`copy.bara.sky`](copy.bara.sky) pins: all of it but their check proxy, which nothing here installs. Never edited here: what we need different goes in `services/status/uptime.config.ts`, or to them as a pull request |
| `runner-node/` | Prepares one bare-metal machine to run the jobs of private repositories, each in a virtual machine that is destroyed after it: [`runner-node/README.md`](runner-node/README.md). The one folder that is applied on a machine and not by a workflow |
| `claims/` | Asks GitHub every week which claims it gives a job of a called workflow, called directly and two calls deep as a project calls it, and compares them with the recorded ones: the brokers decide on them |
| `inherited/` | What every repository inherits |
| `migrate/` | Moves a repository to a breaking release: the one command that a repository runs from a checkout, not from what it inherits |
| `lib/` | What two folders share |

[`inherited/README.md`](inherited/README.md) explains the commands and what comes with them. Each workflow in
[`.github/workflows/`](.github/workflows) starts with a comment that says what it does and who calls it.

## Using it

A new repository starts from `cocreiamo/template`, which already includes `inherited/` and calls `lifecycle.yml`.
Both are named by the commit of a release, with the version beside it:

    uses: cocreiamo/platform/.github/workflows/lifecycle.yml@<commit> # <version>

The commit is written in two places, the include of `mise.toml` and this line, and `check:shape` fails when
they disagree. The commands run on Node 24 or newer, which a repository names among its own tools; they bring every
other tool they need, from the `mise.lock` of this repository at that commit.

The weekly update of the dependencies proposes the next release.

## Moving a repository to a breaking release

A breaking release carries its migration, as a command: [`migrate/`](migrate/migrate.ts). A repository cannot inherit
it, because what it inherits is of the release it follows now. So fetch the release, and run the file in the folder of
the repository, with a Node that mise brings without reading the `mise.toml` there, which a fresh clone does not trust yet:

    git clone --depth 1 --branch <version> https://github.com/cocreiamo/platform.git <folder>
    mise --no-config exec node@24 -- node <folder>/migrate/migrate.ts

It moves the two pins to that release, takes away what the release made inherited, copies the files that are the same
everywhere, writes the platforms that the tools are locked for, and asks mise to lock for them over the `mise.lock`
that is there. It prints what it took away, what it kept and why, and what is left for a person. It does not commit:
read `git diff`, commit, and run `mise run ci`. It can be run again, and it moves a repository from any release that
is still supported, which is 30 days. `mise lock` needs the network: when it fails, the command leaves the repository
as it was, and the next run moves it.

The notes of a breaking release say what breaks. For the move they give these two lines with their version, and list
only what the command leaves to a person.

## Where a job runs

Every job runs on a runner of GitHub, until an organization turns on a runner of its own. No repository chooses,
and no workflow of a repository changes.

To turn it on, an organization such as `example-org` does two things in its settings:

1. Puts its runner in a runner group that only private repositories may use.
2. Sets the organization variable `RUNNER_OF_PRIVATE_REPOSITORIES` to the one label of that runner, visible to its
   private repositories. For a node of [`runner-node/`](runner-node/README.md) the label is the name of the scale
   set, `linux-x64-ephemeral`.

From then on every job of a private repository runs there, the jobs that hold a credential too: the organization
pays GitHub for no minute of a private repository. Every job of a public repository runs on a runner of GitHub, as
before. Two jobs never run in a private repository and name a runner of GitHub: Scorecard and CodeQL.
[`lifecycle/runner.test.ts`](lifecycle/runner.test.ts) holds every other job to the one line.

### What gets wider

Before, the runner of an organization was given what the code of a project may hold: the build cache. Now it is
given what a job is given.

- A credential goes to a job on a machine that the organization operates: the key of a hosting, the password of
  the backups, the credentials that the brokers give for Cloudflare and for GitHub, the token that writes a release.
- Whoever controls that machine controls those jobs: what they run, what they publish, and every credential they
  are given while they run.
- Each job has a virtual machine of its own, new, and destroyed after the job. So a job does not reach the
  credentials of another job. This holds as long as the host holds: the host is what is trusted, as GitHub is
  trusted for its runners. [`runner-node/README.md`](runner-node/README.md#what-is-not-protected) says what is
  not protected.
- The identity of such a job says `runner_environment: self-hosted`, signed by GitHub. A broker whose rule asks
  for `github-hosted` refuses the job. The organization changes its rules to accept `self-hosted` for
  `repository_visibility: private`, and for no public repository: do it before the variable is set, or every job
  with a credential fails until then.
- The rule of the job stays: a job that holds a credential runs no code of the project, and asks for the credential
  last ([`lifecycle/credentials.test.ts`](lifecycle/credentials.test.ts)).

What does not get wider: a public repository. Its jobs, its releases and their signed provenance stay on runners
of GitHub. A private repository is not signed, on either runner.

The machine of such a job must bring what [`lib/of-the-machine.json`](lib/of-the-machine.json) lists, and nothing
else is used of it: a shell, the core programs, git, the programs that unpack, and the libraries that the locked
tools open. No Docker. A node of `runner-node/` builds its image from that file. Each job installs mise and its
tools again, since the machine is new: correct, and slower than a machine that has them.

To turn it off, take the variable away: the next job runs at GitHub. While the variable names a label that no
runner has, the jobs of private repositories wait for one and do not start.

## One environment

A job on a runner of GitHub and a job on the runner of an organization find the same programs, and so does a
command on a computer. A program is started with a `PATH` that holds two things: the tools that a `mise.lock`
names, of the platform or of the project, and the programs of [`lib/of-the-machine.json`](lib/of-the-machine.json),
each there with its reason. A runner of GitHub has `jq`, `gh`, `python3`, Docker and a browser; none is found
unless a lock names it. So a command that leans on one fails on the first machine that runs it, and says what to
write, instead of months later on a smaller machine.

- In a job, [`.github/actions/mise`](.github/actions/mise/action.yml) closes the `PATH` of every step after it.
- On a computer, `mise run ci` and `mise run check` start every command that way, and so does every program that
  a command of the platform starts ([`lib/run.ts`](lib/run.ts)).
- A command that fails for it says which program, and the line to write: lock it as a tool in `[tools]` of
  `mise.toml` and run `mise lock`. Only what no tool can bring is asked of the machine, in that file, with a
  reason: it then goes into the image of the runner.

What it does not close: a program named by its whole path (`/usr/bin/jq`) still starts, and a locked tool still
opens a library that the machine happens to have. The image of `runner-node/` has only the listed packages, and
the libraries that the runner agent of GitHub installs for itself; a runner of GitHub has many more.

## Going back after a wrong publish

A site or a service published here is a Cloudflare Worker, and each publish is a version of it named after the commit.

A site says which commit it serves: the publish writes it in `/.well-known/version`, and then asks the domain of
`resources.yaml` for that file until the answer is the commit it published (`curl https://<domain>/.well-known/version`
asks the same). When the job fails with "does not serve it", the publish happened and the address shows another
version: the domain points to another Worker, a cache stands in front of it, or the site does not answer at
`https://<domain>`. Nothing was taken back. Correct what is wrong and publish again (`do: publish`), or go back:

- **Revert the commit** on `main` of the project: the next publish replaces the wrong version. The slower way, and
  the one that leaves `main` true.
- **`wrangler rollback --name <worker>`**, with your own sign-in: the version before is live in seconds. Then revert
  the commit all the same, or the next publish brings the wrong version back.

## How it is made

- Each capability has its folder, named after what it does, with its command, its logic and its tests. What two of
  them share is in `lib/`.
- The commands are TypeScript, run by Node. No shell scripts.
- A test starts a program through [`lib/run-in-test.ts`](lib/run-in-test.ts) and no other way: the program is asked
  for no colours, is not told that it is in a job, and has no terminal, so it writes the same text everywhere.
- A job that holds a credential runs no code of the project, and a job that runs code of the project holds none. No
  credential is stored: a job asks a broker for one that ends by itself, and the broker gives it only to a released
  version of this repository.
- This repository inherits the commands of `inherited/` like the others, from here instead of from a release. Its
  workflows are what it gives to the projects: [`.github/own-workflows`](.github/own-workflows) names each with its reason.

## Working here

    mise run setup    # once, after the clone
    mise run ci       # everything a pull request must pass
    mise tasks        # every command

A release is asked for, and the pipeline makes it. On `main`, run the workflow
[`platform-release`](.github/workflows/platform-release.yml) with the version and the notes, in the browser or with
`gh workflow run platform-release.yml --ref main -f version=v1.2.3 -F notes=@notes.md`. It refuses, with the reason,
unless `main` and `main-green` hold the same commit, the version is the next patch, minor or major after the newest
release, its kind is at least what the commits since then need (`feat` a minor; `!` or `BREAKING CHANGE` a major), a
major has its migration, and the notes say something. Then an administrator approves the run, the tag is created with
the notes as its message, and the push of the tag makes the release: the source, its SBOM and a signed provenance
attestation, which nobody can change afterwards. The brokers must then learn the new version before a project can
use it.

A breaking release, `v9.0.0`, carries its migration. Before asking for it, write its line in `breakingReleases` of
[`migrate/migration.ts`](migrate/migration.ts), which says what the command does for it or why nothing, and add to
[`migrate/fixtures.ts`](migrate/fixtures.ts) a repository as the release before left it.

Three things that this repository cannot hold are declared in `cocreiamo/organization`, and the workflow ends with
one line that names the missing one until they are there:

- the environment `release` of this repository, with an administrator as its required reviewer and `main` as the only
  branch that may enter;
- the identity `release` of the GitHub credential broker: a token that writes contents here, for the job of
  `platform-release.yml` on `main` that is in that environment, and for no other;
- the App of the broker in the bypass list of the ruleset that lets only an administrator create a tag `v*`.

When the workflow cannot run, an administrator makes the tag from a computer, on the commit of `main-green`:
`git tag -a v1.2.3 -m "<the notes>" <commit>`, then `git push origin v1.2.3`. The push makes the same release.
Nothing is checked first, and a tag cannot be taken back: a major without its migration then gets no release, and
`v9.0.1` carries what was missing. Do not make the release itself by hand with `gh release create`: the pipeline then
finds it made, and it has no files and no attestation.

## Security

How to report a vulnerability: [SECURITY.md](SECURITY.md).

## Licence

Ours: all rights reserved, no licence is granted ([LICENSE](LICENSE)). UptimeFlare keeps its own, the Apache License
2.0; `REUSE.toml` says which file has which, and `LICENSES/` holds the texts.
