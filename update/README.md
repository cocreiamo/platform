# How a release of the platform reaches the repositories

The release does not reach them all at once. Within half an hour it goes to one repository of each kind, the
canaries: a kind is what the merge of a release runs on main there, read from `resources.yaml`, and whether the
repository is private. When the run on main of every canary has ended green it goes to the others, five at a time.

Every other update goes the same way. At each look Renovate visits only the repositories whose turn it is, so that
no more than five are on their way at once: a repository is on its way while a pull request of Renovate is open
there, or a run on main has not ended. The turn moves with the half hour, so every repository is visited within a
few hours, and a look started by hand visits no more than the look of the clock. Nothing is remembered between two
looks: each reads GitHub again.

A repository stops the roll-out and gets one issue, "A release of the platform is red here", when:

- its main is red at the release;
- the merge queue took its pull request out, or has held it for six hours, or was never asked within two;
- its run on main was cancelled and no other came within two hours: a cancelled run is not read as red;
- it is a canary, and no pull request appeared there after four looks.

A pull request that waits in the queue is not stuck: the queue says that it waits or tests, and that is read from
its comment. The roll-out goes on by itself when that main is green again, or with the next release. Nobody starts
or resumes it: [`update-dependencies.yml`](../.github/workflows/update-dependencies.yml) looks every half hour, and
`gh workflow run update-dependencies.yml` looks at once. [`update/roll-out.ts`](roll-out.ts) decides.

The other updates, of the dependencies of a project and of the code it copies, are explained with what a project inherits: [`inherited/dependency-updates.md`](../inherited/dependency-updates.md).
