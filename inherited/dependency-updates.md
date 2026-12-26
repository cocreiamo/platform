# How the dependencies are updated

The rules are in [`dependency-updates.json`](dependency-updates.json), which Renovate reads for every repository. Part of [what every project inherits](README.md).

**Dependencies** are updated every few hours, in no more than five repositories at once, with the rules in `dependency-updates.json`. A project writes a `renovate.json` only
to add an exception. Each update asks the merge queue for itself, with the comment `/trunk merge` on its pull
request, as a person would: a repository needs no label and no setting for it. The queue verifies the update and
merges it; one that fails there stays open for a person to read. The rules move the include of the commands of the platform, and its call, to the tag of a newer
release. That update comes to a repository in its turn: one repository of each kind takes a release first, and the
others, five at a time, when it is green there ([`update/README.md`](../update/README.md) says how). The include of the commands of any other repository of ours is named by a commit, and moves to the commit of a newer release:

    "git::https://github.com/cocreiamo/<repository>.git//<folder>?ref=<commit>", # <version>

A repository that offers commands publishes releases for this, `v1.2.3` tags, as every repository here can. An
include with no version after the commit is not read, and stays where it is.
Node comes in one pull request, named Node.js, in every place of a repository that names it: `mise.toml` with its
lock, an image of Node, and `@types/node`. No rule holds its major.
Nothing is proposed in `.github/workflows/scorecard.yml`, which is the file of this repository to the letter: it
is updated here.
