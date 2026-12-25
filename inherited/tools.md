# The tools of a project and of the commands

What `check:tools` holds, where the tools of the inherited commands come from, and how another repository offers commands of its own. Part of [what every project inherits](README.md).

**Tools** of a project are locked in its `mise.lock`: each version with the address and the checksum of its
download, so a download that changes no longer installs. `mise lock` writes it (commit `.mise/locks` with it), and
`check:tools` fails when it is missing or behind `mise.toml`, or when the project names no Node.

**The tools of the commands**, such as actionlint, gitleaks, reuse and Lighthouse CI, are not tools of the project. They
are named in the [`mise.toml`](../mise.toml) of this repository and locked in its `mise.lock`. mise fetches the whole
repository with the commands, at the release that the project follows, and a command installs what it needs from
that lock the first time it runs ([`lib/tool.ts`](../lib/tool.ts)). So the `mise.lock` of a project holds only its
own tools, and a release that changes a tool here changes only the release that a project names. A tool made
of packages, from npm or from PyPI, is locked whole: `mise.lock` holds the digest of a file in `.mise/locks/` that
names every package with its hash, and neither mise nor uv installs a file whose hash is another.
The commands that publish and back up a WordPress site copy with the rsync of this repository, `conda:rsync`. They
reach the hosting with the `ssh` of the runner, and what they start there (`php -l`, `wp`, `mysqldump`) is of the
hosting: no lock here names those.

**A repository that offers commands to others** does it as this one does: another repository includes its folder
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
