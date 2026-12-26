# Moving a repository to a breaking release

The update of the dependencies runs this move itself, in the pull request of the breaking release. By hand it is needed only
when that failed.

A breaking release carries its migration, as a command: [`migrate/`](migrate.ts). A repository cannot inherit
it, because what it inherits is of the release it follows now. So fetch the release, and run the file in the folder of
the repository, with a Node that mise brings without reading the `mise.toml` there, which a fresh clone does not trust yet:

    git clone --depth 1 --branch <version> https://github.com/cocreiamo/platform.git <folder>
    mise --no-config exec node@26 -- node <folder>/migrate/migrate.ts

It writes the tag of that release in the two places, and in every other call of a workflow of this repository that
named a commit with its version. It takes away what the release made inherited, copies the files that are the same
everywhere, writes the platforms that the tools are locked for, adds `.claude/` to `.gitignore` where git does not
ignore that folder, and asks mise to lock for them over the `mise.lock` that is there. It prints what it took away, what it kept and why, and what is left for a person. It does not commit:
read `git diff`, commit, and run `mise run ci`. It can be run again, and it moves a repository from any release that
is still supported, which is 30 days. `mise lock` needs the network: when it fails, the command leaves the repository
as it was, and the next run moves it.

The notes of a breaking release say what breaks. For the move they give these two lines with their version, and list
only what the command leaves to a person.

## Writing the migration of a breaking release

A breaking release, `v9.0.0`, carries its migration. Before releasing it, write its line in `breakingReleases` of
[`migrate/migration.ts`](migration.ts), which says what the command does for it or why nothing, and add to
[`migrate/fixtures.ts`](fixtures.ts) a repository as the release before left it.
