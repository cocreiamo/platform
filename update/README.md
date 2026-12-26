# How a release of the platform reaches the repositories

The release does not reach them all at once. Within half an hour it goes to one repository of each kind, the
canaries: a kind is what the merge of a release runs on main there, read from `resources.yaml`, and whether the
repository is private. When the run on main of every canary has ended green it goes to the others, five at a time.
A repository that is red on main at the release, or whose pull request for it has not merged after two hours, stops
the roll-out and gets one issue, "A release of the platform is red here". It goes on by itself when that main is
green again, or with the next release. Nobody starts or resumes it:
[`update-dependencies.yml`](../.github/workflows/update-dependencies.yml) looks every half hour, and
`gh workflow run update-dependencies.yml` looks at once. [`update/roll-out.ts`](roll-out.ts) decides.

The other updates, of the dependencies of a project and of the code it copies, are explained with what a project inherits: [`inherited/dependency-updates.md`](../inherited/dependency-updates.md).
