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
| needs a domain and its DNS records | `domain:` in its `resources.yaml`. The merge queue plans the change, and main applies that plan or nothing. The pull request shows a plan to read when it has the label `plan` |
| takes a record away, or changes one so that it must be made again | `destroys: [domain.<record>]` in its `resources.yaml`, for that change alone: the plan that is refused says the word to write |
| is a WordPress to back up every night | `hosting:` and `back-up:` in its `resources.yaml` ([runbook](back-up/wordpress/runbook.md)) |
| serves its Tag Manager from its own domain | `tag-manager: {}` in its `resources.yaml` |
| releases by pushing a `v1.2.3` tag | nothing more: `lifecycle.yml` sees the tag |
| needs its dependencies updated, a few repositories at a time, and each release of the platform in its turn | nothing more: `update-dependencies.yml` runs here, with the rules in `inherited/dependency-updates.json` |
| builds with Bazel | the shared build cache: `cache/` in CI, `services/build-cache/` for people |
| copies the code of others | nothing more: `update-copies.yml` runs here |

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
| `verify/`, `release/`, `update/` | Verify a change, release a version, propose newer versions of what a project uses or copies |
| `provide/`, `publish/`, `back-up/`, `cache/` | Make what `resources.yaml` asks for, put a site or a theme online, store and restore a backup, share the build cache |
| `services/` | What all the projects share and somebody must keep running: `vitals`, `tag-manager`, `status`, `build-cache`, `github-credential-broker`. Who may get which credential is decided in `cocreiamo/organization` |
| `services/status/upstream/` | [UptimeFlare](https://github.com/lyc8503/UptimeFlare) as its authors wrote it, copied at the commit that [`copy.bara.sky`](copy.bara.sky) pins: all of it but their check proxy, which nothing here installs. Never edited here: what we need different goes in `services/status/uptime.config.ts`, or to them as a pull request |
| `job-image/` | The one image that a job runs in, on any runner: its Dockerfile, the list of its packages with their reasons, and the commands that build, publish and prove it |
| `runner-node/` | Prepares one bare-metal machine to run the jobs of private repositories, each in a virtual machine that is destroyed after it: [`runner-node/README.md`](runner-node/README.md). The one folder that is applied on a machine and not by a workflow |
| `claims/` | Asks GitHub every week which claims it gives a job of a called workflow, called directly and two calls deep as a project calls it, and compares them with the recorded ones: the brokers decide on them |
| `inherited/` | What every repository inherits |
| `migrate/` | Moves a repository to a breaking release: the one command that a repository runs from a checkout, not from what it inherits |
| `lib/` | What two folders share |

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

## Moving a repository to a breaking release

The update of the dependencies runs this move itself, in the pull request of the breaking release. By hand it is needed only
when that failed.

A breaking release carries its migration, as a command: [`migrate/`](migrate/migrate.ts). A repository cannot inherit
it, because what it inherits is of the release it follows now. So fetch the release, and run the file in the folder of
the repository, with a Node that mise brings without reading the `mise.toml` there, which a fresh clone does not trust yet:

    git clone --depth 1 --branch <version> https://github.com/cocreiamo/platform.git <folder>
    mise --no-config exec node@26 -- node <folder>/migrate/migrate.ts

It writes the tag of that release in the two places, and in every other call of a workflow of this repository that
named a commit with its version. It takes away what the release made inherited, copies the files that are the same
everywhere, writes the platforms that the tools are locked for, and asks mise to lock for them over the `mise.lock`
that is there. It prints what it took away, what it kept and why, and what is left for a person. It does not commit:
read `git diff`, commit, and run `mise run ci`. It can be run again, and it moves a repository from any release that
is still supported, which is 30 days. `mise lock` needs the network: when it fails, the command leaves the repository
as it was, and the next run moves it.

The notes of a breaking release say what breaks. For the move they give these two lines with their version, and list
only what the command leaves to a person.

## Where a job runs

Every job of a private repository runs on the runner of its organization, and every job of a public repository on
a runner of GitHub. An organization that names no runner of its own gets a runner of GitHub for both. No repository
chooses, and no workflow of a repository says which.

Two jobs never run in a private repository and name a runner of GitHub: Scorecard and CodeQL.
[`lifecycle/runner.test.ts`](lifecycle/runner.test.ts) holds every other job to the one line.

### What the runner of an organization is given

What a job is given, the jobs that hold a credential too: the organization pays GitHub for no minute of a private
repository.

- A credential goes to a job on a machine that the organization operates: the key of a hosting, the password of
  the backups, the credentials that the brokers give for Cloudflare and for GitHub, the token that writes a release.
- Whoever controls that machine controls those jobs: what they run, what they publish, and every credential they
  are given while they run.
- Each job has a virtual machine of its own, new, and destroyed after the job. So a job does not reach the
  credentials of another job. This holds as long as the host holds: the host is what is trusted, as GitHub is
  trusted for its runners. [`runner-node/README.md`](runner-node/README.md#what-is-not-protected) says what is
  not protected.
- The identity of such a job says `runner_environment: self-hosted`, signed by GitHub. A broker whose rule asks
  for `github-hosted` refuses the job: the rules of the organization accept `self-hosted` for
  `repository_visibility: private`, and for no public repository.
- A job that holds a credential runs no code of the project, and asks for the credential last
  ([`lifecycle/credentials.test.ts`](lifecycle/credentials.test.ts)).

A public repository is given to no such runner: its jobs, its releases and their signed provenance are on runners
of GitHub. A private repository is not signed, on either runner.

A runner brings what [the image of a job](#the-image-of-a-job) says, and the image brings the rest. A job that does
not run in the image yet also needs git, bash, curl, tar, gzip, xz and zstd on the machine, and installs mise and
its tools as it starts. What a project uses beyond the image must be among its tools in `mise.toml`.

### Turning it on and off

To turn it on, an organization such as `example-org` does three things in its settings, in this order:

1. Makes the rules of its brokers accept `runner_environment: self-hosted` for a private repository. Without this,
   every job with a credential fails once the variable is set.
2. Puts its runner in a runner group that only private repositories may use.
3. Sets the organization variable `RUNNER_OF_PRIVATE_REPOSITORIES` to the one label of that runner, visible to its
   private repositories. For a node of [`runner-node/`](runner-node/README.md) the label is the name of the scale
   set, `linux-x64-ephemeral`.

To turn it off, take the variable away: the next job runs at GitHub. While the variable names a label that no
runner has, the jobs of private repositories wait for one and do not start.

## The image of a job

A runner is bare compute: a new machine with the runner agent and Docker, on GitHub's side and on an organization's
own. Everything else that a job needs is in one image, `ghcr.io/cocreiamo/job`, which this repository publishes and
anybody can pull. A job runs in it with `container:`, the same image on both runners. There is no image of one
repository, and no secret in the image.

The job `Verify` of [`verify.yml`](.github/workflows/verify.yml) runs in it: `mise run ci` of every repository,
on a runner of GitHub and on the runner of an organization alike. The other jobs that run commands follow.
[`prove-job-image.yml`](.github/workflows/prove-job-image.yml) runs `mise run ci` in an image that a person names,
here and, called from a private repository, on the runner of its organization. It first starts `python3` and `git`
as the commands start them, because the `ci` of a project that uses neither would not tell that they are missing.

What it holds, all of it in [`job-image/`](job-image/Dockerfile):

- Ubuntu 24.04, named by its digest, with the packages that [`job-image/packages`](job-image/packages) lists, each
  with its reason, at the versions of one dated snapshot of Ubuntu. The shell, `git`, tar, the certificates, the
  libraries that the locked tools and a Chrome open, and `python3`: a command written in Python starts with the
  `python3` of the machine and asks for its locked Python after that, as [`inherited/README.md`](inherited/README.md)
  says of a repository that offers commands to others.
- `git` is not the one of Ubuntu 24.04, which stays at 2.43: it comes from the
  [PPA of its maintainers](https://launchpad.net/~git-core/+archive/ubuntu/ppa), read at the date of the same
  snapshot and checked against the key in [`job-image/git-core.asc`](job-image/git-core.asc). A runner of GitHub
  has that git too, and Copybara asks for 2.44 or later.
- mise, at the version that the jobs install today, checked against its checksum.
- Every tool of the [`mise.lock`](mise.lock) of this repository, installed in `/opt/mise`: Node, the scanners, Java,
  Python, `gh`, the Chrome that measures the pages and the others. An inherited command finds its tool there and
  downloads nothing.

What it does not hold: a tool of one project, an ssh client, a compiler, Docker. Its user is root:
the runner starts the container and mounts the workspace, which belongs to the user of the runner, and gives the
job a `HOME` of its own. GitHub says of the images of its Docker actions that another user cannot reach the
workspace, and says nothing else for a job container.

**A tool of its own.** A project does nothing new: it names the tool in `[tools]` of its `mise.toml`, and mise
installs it when the job runs, as today.

**How a version is chosen.** A job names the image by its digest, which no later build can change. The workflows
of a release of the platform name one digest, so a repository gets the image with the release it follows, and
chooses nothing. That image was built before the commit that names it: when a later change adds a tool or moves
one, a job installs that one tool as it starts, and the next change of the digest brings it into the image. The tag of an image is only the hash
of the files it was built from (`inputs-…`): it says which inputs, and moves when the same inputs are built again.

**Publishing it.** [`publish-job-image.yml`](.github/workflows/publish-job-image.yml) builds and pushes when a file
that the image is built from changes on `main`, signs the provenance of what it pushed, and prints the digest,
with the line of `verify.yml` that names it: the digest and, after it, the tag of the files that built it. A person
proves that image with [`prove-job-image.yml`](.github/workflows/prove-job-image.yml) and writes the line. Until
then the jobs run in the image before it, and `mise run release:platform` refuses a release: the files of its
commit are not the ones that `verify.yml` says its image was built from.
Anyone checks an image with `gh attestation verify oci://ghcr.io/cocreiamo/job@<digest> --repo cocreiamo/platform`.
To try the Dockerfile on a computer with Docker: `mise run job-image:build`, which publishes nothing.

Two things stay with a person. The first publish creates the package, and an owner of the organization makes it
public, once, in its settings. And Renovate proposes a newer digest of Ubuntu, but nothing proposes a newer date
of the snapshot, nor the checksum of a newer mise: `ARG SNAPSHOT` and `ARG MISE_SHA256` of the Dockerfile are
changed by hand, the second together with the version in `.github/actions/mise/action.yml`. A newer date brings
the git that the PPA had then.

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
  credential of Cloudflare or of GitHub is stored: a job asks a broker for one that ends by itself, and the broker of
  Cloudflare gives it only to a released version of this repository.
- This repository inherits the commands of `inherited/` like the others, from here instead of from a release. Its
  workflows are what it gives to the projects: [`.github/own-workflows`](.github/own-workflows) names each with its reason.

## Working here

    mise run setup    # once, after the clone
    mise run ci       # everything a pull request must pass
    mise tasks        # every command

A release names a commit that the merge queue has verified. An administrator runs one command, on `main`:

    mise run release:platform v1.2.3

It refuses, with the reason, unless the commit is the one that `main` holds, the version is the next patch, minor or
major after the newest release, its kind is at least what the commits since then say (`feat` a minor; `!` or
`BREAKING CHANGE` a major), and a major has its migration. Then GitHub makes the tag and the release on that commit,
and nobody can change either afterwards. No workflow runs: the gate was the merge queue, and whether a change breaks is
for a person to know. A repository takes the platform by that tag, from git, so there is no archive to sign; Renovate
proposes the new version in the repositories that follow, and for a major it runs the migration in the same pull
request.

The release does not reach them all at once. Within half an hour it goes to one repository of each kind, the
canaries: a kind is what the merge of a release runs on main there, read from `resources.yaml`, and whether the
repository is private. When the run on main of every canary has ended green it goes to the others, five at a time.
A repository that is red on main at the release, or whose pull request for it has not merged after two hours, stops
the roll-out and gets one issue, "A release of the platform is red here". It goes on by itself when that main is
green again, or with the next release. Nobody starts or resumes it:
[`update-dependencies.yml`](.github/workflows/update-dependencies.yml) looks every half hour, and
`gh workflow run update-dependencies.yml` looks at once. [`update/roll-out.ts`](update/roll-out.ts) decides.

A breaking release, `v9.0.0`, carries its migration. Before releasing it, write its line in `breakingReleases` of
[`migrate/migration.ts`](migrate/migration.ts), which says what the command does for it or why nothing, and add to
[`migrate/fixtures.ts`](migrate/fixtures.ts) a repository as the release before left it.

## Security

How to report a vulnerability: [SECURITY.md](SECURITY.md).

## Licence

Ours: all rights reserved, no licence is granted ([LICENSE](LICENSE)). UptimeFlare keeps its own, the Apache License
2.0; `REUSE.toml` says which file has which, and `LICENSES/` holds the texts.
