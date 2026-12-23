# Platform

What every Cocreiamo project gets without writing it: the commands of a project and the workflows that verify,
release and publish it. A project says only what is different.

Public so that it can be read, and so that the workflows can be called from any of our repositories. It is made for
our own projects: nothing here is promised to others.

## What a project gets

| A project that | Gets it from |
|---|---|
| wants the same commands as the others: `mise run setup`, `check`, `build`, `test`, `ci` | [`project/`](project/README.md), which its `mise.toml` includes |
| wants every pull request verified in the same way | `verify-project.yml` |
| releases by pushing a `v1.2.3` tag | `release-project.yml` |
| needs its dependencies updated every week | `update-dependencies.yml`, with the rules in `project/dependency-updates.json` |
| is a static site | `publish-static-site.yml` |
| is a WordPress site | `publish-wordpress-theme.yml`, and the two workflows that back it up and restore it ([runbook](back-up/wordpress/runbook.md)) |
| needs a domain, storage or a database | `provide-resources.yml`, which reads its `resources.yaml` |
| serves its Tag Manager from its own domain | `serve-tag-manager-from-site-subdomain.yml` |
| builds with Bazel | the shared build cache: `cache/` in CI, `services/build-cache/` for people |
| copies the code of others, or is a fork | `propose-new-copies.yml`, `propose-updates-from-upstream.yml` |
| releases only what was tested | `advance-branch-to-tested-commit.yml` |

The other workflows publish services that all the projects share: the status page, the telemetry of the browsers and
who may see it.

## Where things are

Each folder is named after what it does for a project, and holds its command, its logic and its tests.

| Folder | What it does |
|---|---|
| `verify/`, `release/`, `update/`, `promote/` | Verify a change, release a version, propose newer versions of what a project uses or copies, move `main-green` to a tested commit |
| `provide/`, `publish/`, `back-up/`, `cache/` | Make what `resources.yaml` asks for, put a site or a theme online, store and restore a backup, share the build cache |
| `services/` | What all the projects share and somebody must keep running: `vitals`, `tag-manager`, `status`, `build-cache`, `github-credential-broker`. Who may get which credential is decided in `cocreiamo/organization` |
| `project/` | What every repository inherits |
| `lib/` | What two folders share |

[`project/README.md`](project/README.md) explains the commands and what comes with them. Each workflow in
[`.github/workflows/`](.github/workflows) starts with a comment that says what it does and shows the lines that call it.

## Using it

A new repository starts from `cocreiamo/template`, which already includes `project/` and calls `verify-project.yml`.
Both are named by the commit of a release, with the version beside it:

    uses: cocreiamo/platform/.github/workflows/verify-project.yml@<commit> # <version>

The weekly update of the dependencies proposes the next release.

## Going back after a wrong publish

A site or a service published here is a Cloudflare Worker, and each publish is a version of it named after the commit.

- **Revert the commit** on `main` of the project: the next publish replaces the wrong version. The slower way, and
  the one that leaves `main` true.
- **`wrangler rollback --name <worker>`**, with your own sign-in: the version before is live in seconds. Then revert
  the commit all the same, or the next publish brings the wrong version back.

## How it is made

- Each capability has its folder, named after what it does, with its command, its logic and its tests. What two of
  them share is in `lib/`.
- The commands are TypeScript, run by Node. No shell scripts.
- A job that holds a credential runs no code of the project, and a job that runs code of the project holds none. No
  credential is stored: a job asks a broker for one that ends by itself, and the broker gives it only to a released
  version of this repository.
- This repository inherits `project/` like the others, from here instead of from a release.

## Working here

    mise run setup    # once, after the clone
    mise run ci       # everything a pull request must pass
    mise tasks        # every command

A release is a `v1.2.3` tag pushed by an administrator. The brokers must then learn the new version before a project
can use it.

## Security

How to report a vulnerability: [SECURITY.md](SECURITY.md).

## Licence

All rights reserved: no licence is granted ([LICENSE](LICENSE)).
