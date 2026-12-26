# The shared build cache

For a project that builds with Bazel. `cache/` is the action that a job uses; the service that people read is in [`services/build-cache/`](../services/build-cache), and the command that connects a computer is inherited: [`build-cache:connect`](../inherited/tasks/build-cache/connect.ts).

**Bazel** builds a project that has a `MODULE.bazel`. In CI, `verify.yml` starts
[bazel-remote](https://github.com/buchgr/bazel-remote) in the job, in front of the space of the repository in the shared
build cache, and appends to `~/.bazelrc` the settings of `bazelSettings` in [`build-cache.ts`](build-cache.ts):
results come from the cache, every download is asked of the cache first by its checksum
([Remote Asset API](https://github.com/bazelbuild/remote-apis/blob/main/build/bazel/remote/asset/v1/remote_asset.proto)),
with the internet as fallback, and `--lockfile_mode=error`. So a project commits its `MODULE.bazel.lock`, refreshed
by `bazel mod deps --lockfile_mode=update`; its `.bazelversion`, with the checksum of that Bazel in `.bazeliskrc`
(`BAZELISK_VERIFY_SHA256`); and its tools as Bazel downloads pinned by sha256, never what the machine happens to have.
Its `.bazelrc` holds only what is its own. A job that is not `verify` gets the same with the action
[`cache/`](action.yml) (see `platform-ci.yml`, job `use-the-cache`), which [`bazel-project/`](bazel-project) proves.
A person's computer reads the same space, never writes it, and keeps no key: once per project, `mise run
build-cache:connect` signs the person in to Cloudflare Access (with Google, for 24 hours; run it again when the
session ends), writes a credential helper that hands Bazel the token of that session, and writes the config
`build-cache-<repository>` in `~/.bazelrc`. Bazel then reads `https://cache.cocreiamo.com/bazel/<repository id>`, the
Worker [`services/build-cache/`](../services/build-cache), Bazel's HTTP cache on the bucket, read only. Without a session Bazel misses the cache
and builds by itself. Downloads come from the internet there, as the Remote Asset API is not served to people: the
repository cache of the computer keeps them. The project's `.bazelrc` names the config
(`common --config=build-cache-<repository>`) and defines it with a flag that changes nothing, so that CI and a computer
not connected run as before.
