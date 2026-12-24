// Where the copy of UptimeFlare is, and where the page and the checker built from it are between the job that builds
// them and the one that publishes them. copy.bara.sky, .copied and REUSE.toml name the first; publish-status.yml
// carries the second as an artifact, and the two wrangler configs name its files. status.test.ts holds them together.

/** From the root of the repository: the code of UptimeFlare, as its authors wrote it. */
export const UPSTREAM = "services/status/upstream";

/**
 * In UPSTREAM: each folder whose package-lock.json build.ts installs, the page and the checker. The copy holds no other
 * package of npm: copy.bara.sky leaves out the rest, so that a reported weakness is always in something that is installed here.
 */
export const INSTALLED = ["", "worker"] as const;

/** From the root of the repository: what build.ts writes and publish.ts reads. */
export const BUILT = "services/status/built";

/** The file that each Worker starts from, in BUILT. */
export const ENTRY = { checker: "checker/index.js", page: "page/_worker.js/index.js" } as const;
