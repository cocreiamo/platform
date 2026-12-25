# Where a job runs

Every job of a private repository runs on the runner of its organization, and every job of a public repository on
a runner of GitHub. An organization that names no runner of its own gets a runner of GitHub for both. No repository
chooses, and no workflow of a repository says which.

Two jobs never run in a private repository and name a runner of GitHub: Scorecard and CodeQL.
[`lifecycle/runner.test.ts`](runner.test.ts) holds every other job to the one line.

## What the runner of an organization is given

What a job is given, the jobs that hold a credential too: the organization pays GitHub for no minute of a private
repository.

- A credential goes to a job on a machine that the organization operates: the key of a hosting, the password of
  the backups, the credentials that the brokers give for Cloudflare and for GitHub, the token that writes a release.
- Whoever controls that machine controls those jobs: what they run, what they publish, and every credential they
  are given while they run.
- Each job has a virtual machine of its own, new, and destroyed after the job. So a job does not reach the
  credentials of another job. This holds as long as the host holds: the host is what is trusted, as GitHub is
  trusted for its runners. [`runner-node/README.md`](../runner-node/README.md#what-is-not-protected) says what is
  not protected.
- The identity of such a job says `runner_environment: self-hosted`, signed by GitHub. A broker whose rule asks
  for `github-hosted` refuses the job: the rules of the organization accept `self-hosted` for
  `repository_visibility: private`, and for no public repository.
- A job that holds a credential runs no code of the project, and asks for the credential last
  ([`lifecycle/credentials.test.ts`](credentials.test.ts)).

A public repository is given to no such runner: its jobs, its releases and their signed provenance are on runners
of GitHub. A private repository is not signed, on either runner.

A runner brings what [the image of a job](../job-image/README.md) says, and the image brings the rest. A job that does
not run in the image yet also needs git, bash, curl, tar, gzip, xz and zstd on the machine, and installs mise and
its tools as it starts. What a project uses beyond the image must be among its tools in `mise.toml`.

## Turning it on and off

To turn it on, an organization such as `example-org` does three things in its settings, in this order:

1. Makes the rules of its brokers accept `runner_environment: self-hosted` for a private repository. Without this,
   every job with a credential fails once the variable is set.
2. Puts its runner in a runner group that only private repositories may use.
3. Sets the organization variable `RUNNER_OF_PRIVATE_REPOSITORIES` to the one label of that runner, visible to its
   private repositories. For a node of [`runner-node/`](../runner-node/README.md) the label is the name of the scale
   set, `linux-x64-ephemeral`.

To turn it off, take the variable away: the next job runs at GitHub. While the variable names a label that no
runner has, the jobs of private repositories wait for one and do not start.
