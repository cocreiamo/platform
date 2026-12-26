# The image of a job

A runner is bare compute: a new machine with the runner agent and Docker, on GitHub's side and on an organization's
own. Everything else that a job needs is in one image, `ghcr.io/cocreiamo/job`, which this repository publishes and
anybody can pull. A job runs in it with `container:`, the same image on both runners. There is no image of one
repository, and no secret in the image.

The job `Verify` of [`verify.yml`](../.github/workflows/verify.yml) runs in it: `mise run ci` of every repository,
on a runner of GitHub and on the runner of an organization alike. The other jobs that run commands follow.
[`prove-job-image.yml`](../.github/workflows/prove-job-image.yml) runs `mise run ci` in an image that a person names,
here and, called from a private repository, on the runner of its organization. It first starts `python3` and `git`
as the commands start them, because the `ci` of a project that uses neither would not tell that they are missing.

What it holds, all of it in [`job-image/`](Dockerfile):

- Ubuntu 24.04, named by its digest, with the packages that [`job-image/packages`](packages) lists, each
  with its reason, at the versions of one dated snapshot of Ubuntu. The shell, `git`, tar, the certificates, the
  libraries that the locked tools and a Chrome open, and `python3`: a command written in Python starts with the
  `python3` of the machine and asks for its locked Python after that, as [`inherited/tools.md`](../inherited/tools.md)
  says of a repository that offers commands to others.
- `git` is not the one of Ubuntu 24.04, which stays at 2.43: it comes from the
  [PPA of its maintainers](https://launchpad.net/~git-core/+archive/ubuntu/ppa), read at the date of the same
  snapshot and checked against the key in [`job-image/git-core.asc`](git-core.asc). A runner of GitHub
  has that git too, and Copybara asks for 2.44 or later.
- mise, at the version that [`.github/actions/mise/action.yml`](../.github/actions/mise/action.yml) names for
  every other job, and checked against the checksums that its release signs with the key in
  [`job-image/mise.asc`](mise.asc).
- Every tool of the [`mise.lock`](../mise.lock) of this repository, installed in `/opt/mise`: Node, the scanners, Java,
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

**Publishing it.** [`publish-job-image.yml`](../.github/workflows/publish-job-image.yml) builds and pushes when a file
that the image is built from changes on `main`, signs the provenance of what it pushed, prints the digest, with the
line of `verify.yml` that names it: the digest and, after it, the tag of the files that built it. Its second job
runs `mise run ci` in that image, by its digest. Then anybody with `gh` signed in runs, on `main`:

    mise run job-image:renew

It finds the run that published the files of `main` (and starts one when none did), waits for it, checks that its
proof ended green and that the provenance is this repository's, writes the line on a branch and opens its pull
request, which `mise run merge` sends to the queue. A red proof, or a `main` whose inputs moved meanwhile, writes
nothing. Until that pull request merges, the jobs run in the image before it, and `mise run release:platform`
refuses a release: the files of its commit are not the ones that `verify.yml` says its image was built from.
[`prove-job-image.yml`](../.github/workflows/prove-job-image.yml) proves another image by hand.
Anyone checks an image with `gh attestation verify oci://ghcr.io/cocreiamo/job@<digest> --repo cocreiamo/platform`.
To try the Dockerfile on a computer with Docker: `mise run job-image:build`, which publishes nothing.

Three things stay with a person. The first publish creates the package, and an owner of the organization makes it
public, once, in its settings. And Renovate proposes a newer digest of Ubuntu, but nothing proposes a newer date
of the snapshot: `ARG SNAPSHOT` of the Dockerfile is changed by hand. A newer date brings the git that the PPA had
then. A newer mise needs nobody: Renovate moves its version in `.github/actions/mise/action.yml`, and the image
reads it there. The release key of mise expires on 2028-01-02; when mise names another, `job-image/mise.asc` is
replaced with it, and until then the build stops at the signature. From sixty days before that date,
`mise run job-image:renew` says so each time it runs.
