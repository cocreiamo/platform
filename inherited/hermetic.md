# Hermetic: nothing is installed without a lock

A rule of `check:shape`, in [`hermetic.ts`](hermetic.ts). Part of [what every project inherits](README.md).

**Hermetic**: the same commit installs the same files tomorrow, so nothing is installed without a lock. `check:shape`
reads the workflows, the actions (`action.yml`), `mise.toml`, the files of commands that its `includes` names and the
folders of the commands, line by line, and fails
on `pip install` without `--require-hashes`, `apt install`, `npm install` (not `npm ci`), `npx` of a package that no
`package-lock.json` names, `uvx` and `pipx run`, a download piped to a shell, and a container image that is not named
by its digest (an action or a called workflow of others that is not named by a commit is refused by zizmor, in
`check:workflows`, with the configuration in [`zizmor.yml`](zizmor.yml) and none of the repository's own; the
platform alone is named by the tag of a release, and `check:shape` refuses it at a branch). Each line of the failure names the file, the line and what to write instead; mostly, a tool in
`[tools]` and `mise lock`. It skips what `.copied` lists.
- **PHP and rsync** are on every machine in a version of its own, so a line that starts `php` or `rsync` fails until
  the program is a tool of the repository: `"conda:php" = "<version>"`, `"conda:rsync" = "<version>"`. These are the
  builds of [conda-forge](https://conda-forge.org), and `mise.lock` holds the checksum of every package that each
  is made of.
- **Composer** has four rules. `composer install`, `update` and `require` fail with the composer of the machine: the
  tool is `"github:composer/composer" = { version = "<version>", bin = "composer" }`, and it runs on `conda:php`.
  `composer install` fails where a `composer.json` has no `composer.lock` beside it. It fails where `composer.json`
  does not say `"config": { "preferred-install": "source" }`: Composer checks an archive only when `composer.lock`
  has a checksum for it, GitHub publishes none, and Composer has no setting that refuses such a package. From the
  source, git fetches each package at the commit that `composer.lock` names, and a commit is named by the hash of
  its files, so other files do not install. A package of `composer.lock` with neither a commit of git nor a checksum
  fails too. The folder of a package then holds its `.git` and the files that its authors keep out of the archive,
  such as its tests, and none of that goes online: the build copies `vendor` with `mise run export-packages vendor
  <folder>`, which writes each package as `git archive` exports its commit, so what is published is what the
  archive would hold. And `composer install` is written `COMPOSER_ROOT_VERSION=1.0.0 composer install`: without it
  Composer writes the commit and the branch of the repository in `vendor/composer/installed.php`, and two commits
  never build the same files.
- **What it does not see.** It reads lines, not programs: a command split over two lines; what a program that a
  command starts installs (a `package.json` script, a Dockerfile, a compose file, a shell script outside the folders
  of the commands); a name that only the run knows (`npx $TOOL`, `image: ${{ … }}`); a program named by its path
  (`/usr/bin/rsync`); `docker run` and `docker pull`; other installers (`go install`, `cargo install`, `gem install`,
  `brew`); and the programs that packages start while `npm ci` installs them, which `--ignore-scripts` stops and
  some builds need. Of the programs of the machine it knows `php`, `rsync` and `composer`, and no other: `git`,
  which fetches the packages of Composer and is trusted to check and to export them, `tar`, which unpacks what git
  exports, `ssh`, `curl`, `unzip`, the shell and whatever else a command starts are those of the machine. It does
  not see a library of the machine that a locked tool opens while it runs, as reuse did with libmagic. It does
  not see what Composer runs while it installs
  (the plugins and the scripts of a `composer.json`). A build of conda-forge comes with a checksum and no proof of
  who built it. It stops a mistake, not somebody who wants to go round it. A line that it refuses wrongly is
  rewritten, and the rule is corrected here: there is no way to silence it.
