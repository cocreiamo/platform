// Where the tools run, declared here and nowhere else: the runners of GitHub and the computers of the people who work
// on the projects, which are Linux. mise locks each tool for these platforms, with the address and the checksum of
// its download for each. Three things read this file: check:tools, which asks mise for these platforms; check:shape,
// which asks that the mise.toml of a repository says the same; and the migration, which writes that line and locks
// again. To add a platform: add it here, lock this repository again, and release; the migration carries it to the
// others. It imports nothing: the migration runs from a fresh checkout.

/** The platforms, as mise names them. */
export const lockPlatforms = ["linux-x64"];

/** The line of `[settings]` in a mise.toml that makes a plain `mise lock` lock for them. */
export const lockPlatformsSetting = `lockfile_platforms = [${lockPlatforms.map((each) => `"${each}"`).join(", ")}]`;
