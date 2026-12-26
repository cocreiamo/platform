# What `ci` runs, and when a change is verified

The order is in [`ci.ts`](ci.ts); when the jobs run is decided by [`lifecycle.yml`](../.github/workflows/lifecycle.yml). Part of [what every project inherits](README.md).

**`ci` gives the cheapest answer first.** The inherited checks read the files and the history of the repository, and
no package, so they start at once, beside `update`. A `check:<name>` of the project may need its packages: those
run after `update`, then `build`, then `test`. The pages are measured last and alone. Each step is shown as one
block; when a step fails, the others are stopped and its block is the last one. `mise run check` is as it was:
every check, before a push. [`ci.ts`](ci.ts) holds the order.

**A change is verified once** before it reaches main: when it is sent to the merge queue, on the pull request that
the queue opens from `trunk-merge/*`, on top of what is ahead of it. The pull request of the author is not verified:
`mise run check` ran before the push, and `mise run ci` is there for the rest. No job starts there, and no
machine: every check is reported as skipped. It is the same in every repository, public or private. Main does not
verify it again: the queue merges the very tree that it verified. On main the job
runs `mise run ci build`, which is `update` and `build` alone, and only where `resources.yaml` publishes what
`build` writes; elsewhere it is skipped, and its check is reported all the same. This rests on one thing: nothing
reaches main but through the queue. The rules of the organization refuse any other way, and the platform does not
take their word for it: it asks GitHub who merged, and a push to main that the queue did not make is verified
there, whole, as before.

**A change of `resources.yaml` is planned by the merge queue, and main applies that plan or nothing.** The queue
plans main with the change, which is what reaches main. A plan that fails there keeps the change out where the
queue waits for the check `lifecycle / provide / Provide`; where it does not, main finds no plan and applies
nothing. To read the plan before asking for the merge, put the label `plan` on the pull request:

    gh pr edit <number> --add-label plan

One small job then runs on that pull request, Read, which runs no code of the project, and when the change touches
`resources.yaml` it starts the plan, shown as a comment there.
GitHub reads the labels when a pull request is opened, pushed to or opened again, so put the label before the last
push; a label put after it is read at the next push, or with `gh pr close <number>` and `gh pr reopen <number>`.
A repository that never had the label makes it first, once: `gh label create plan`. The update that moves the
release of the platform shows its plan with no label: its branch, `renovate/platform`, asks for it. A change of
`resources.yaml` that reached main with no plan of the queue is not applied, and the job Provide fails there.
[`provide.yml`](../.github/workflows/provide.yml) says what to do then, and what happens when the queue tests
several pull requests together.
