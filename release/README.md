# Releases

Two things are released from this folder. A project is released by [`release.yml`](../.github/workflows/release.yml), which `lifecycle.yml` calls when a `v1.2.3` tag is pushed: the GitHub release holds the source and its SBOM, and in a public project a signed build provenance. The platform is released by one command.

## Releasing the platform

A release names a commit that the merge queue has verified. An administrator runs one command, on `main`:

    mise run release:platform v1.2.3

It refuses, with the reason, unless the commit is the one that `main` holds, the version is the next patch, minor or
major after the newest release, its kind is at least what the commits since then say (`feat` a minor; `!` or
`BREAKING CHANGE` a major), and a major has its migration. Then GitHub makes the tag and the release on that commit,
and nobody can change either afterwards. No workflow runs: the gate was the merge queue, and whether a change breaks is
for a person to know. A repository takes the platform by that tag, from git, so there is no archive to sign; Renovate
proposes the new version in the repositories that follow, and for a major it runs the migration in the same pull
request.

How the release then reaches the repositories that follow is in [`update/README.md`](../update/README.md); what a breaking release must carry is in [`migrate/README.md`](../migrate/README.md).
