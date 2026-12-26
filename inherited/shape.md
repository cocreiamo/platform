# The shape of a repository

What `check:shape` holds in every repository. The rules are in [`shape.ts`](shape.ts); the two that read every line, [hermetic](hermetic.md) and [elastic](elastic.md), have their own pages. Part of [what every project inherits](README.md).

**The shape** of a repository is what `cocreiamo/template` gave it, and `check:shape` fails when it is lost, with one
line for each loss that names the file and says what to do. [`shape.ts`](shape.ts) defines it, here and nowhere else,
so a release can change it. Every repository has `README.md`, `LICENSE`, `.gitignore`, `REUSE.toml` with the text of
each licence it names in `LICENSES/`, `mise.toml`, and `.github/workflows/lifecycle.yml`, which starts on a pull
request and on a push and is the only workflow that calls `lifecycle.yml` here, from a job named `lifecycle`: the
check that a repository requires, `lifecycle / verify / Verify`, takes its first word from it. The release of the platform is
written in two places, the include above and that call: each names the tag of the release, and
the two agree. Not on the newest release: a repository may follow an older one for a while. `SECURITY.md` and
`.github/workflows/scorecard.yml` are those of this repository, to the letter, in every repository, public or
private: the job of Scorecard skips itself where the repository is private. What a repository writes itself is not
compared.

**`.claude/`** is in no repository: it is the folder that Claude Code keeps in a clone for one person on one machine.
`check:shape` asks git whether it ignores the folder, and fails with the line to add to `.gitignore`, `.claude/`; it
fails on a file under it that git tracks, too. The template has the line, and the platform as well.

**Workflows**: `.github/workflows/` holds `lifecycle.yml` and `scorecard.yml`, and no other file. What a project
verifies, builds or publishes is a command that `lifecycle.yml` runs. A repository that needs a workflow of its own
all the same names it in `.github/own-workflows`, one on a line with the reason, and `check:shape` fails on a file
that is not named there, and on a line that names a file no longer there:

    # .github/own-workflows
    catalogs.yml: the catalogs are verified against the schema of their standard

**The platforms** that the tools are locked for are declared once, in
[`lib/lock-platforms.ts`](../lib/lock-platforms.ts): Linux (`linux-x64`), which is what the runners of GitHub and
our computers are. A tool is not locked for macOS or Windows, and nothing here is tried on them. A plain `mise lock`
reads the platforms in the `mise.toml` beside it, so every repository has the line `lockfile_platforms =
["linux-x64"]`, and `check:shape` fails when it says anything else. To add a platform, add it to that file and
release: the migration writes the line in each repository and locks again.
