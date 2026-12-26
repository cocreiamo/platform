// What check:boundaries allows beside its rules: the links between folders of today, each with its reason, and how
// many function names are declared in two files. A new link is a decision, written here in the change that needs it.
import type { Links } from "./boundaries.ts";

/** Each folder that imports another folder which is neither lib/ nor inherited/, and why. */
export const links: Links = {
    "inherited -> cache": "build-cache:connect gives a person the settings of Bazel that cache/ gives a job, from the one place that writes them",
    "lifecycle -> job-image": "the test of where a job runs holds every `container:` to the one name of the image",
    "lifecycle -> provide": "lifecycle.yml decides which jobs run from resources.yaml, and provide/ is what reads and validates that file",
    "provide -> lifecycle": "a test follows a change from the merge queue to main, and asks lifecycle/ which jobs run at each step",
    "publish -> lifecycle": "a test follows the built files from the push on main to the address, and asks lifecycle/ which jobs that push starts",
    "publish -> verify": "the same test keeps the built folders with the code of verify/ that keeps them in a job, and publishes what it kept",
    "release -> job-image": "a release is refused when the image that verify.yml names was built from other files, and job-image/ is what says which files built an image",
    "release -> migrate": "a major release of the platform is refused without its migration, and its notes say what the migration leaves to a person",
    "update -> lifecycle": "the roll-out of a release sorts the repositories by what a merge runs on main there, which lifecycle/ decides",
};

/**
 * How many function names two or more files declare today, test files not counted. It does not rise: lower it when
 * the count falls.
 */
export const DUPLICATED_NAMES_CEILING = 14;
