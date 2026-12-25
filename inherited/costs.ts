// What one worker of each kind of work costs: the one table that inherited/machine.ts divides a machine by. A command of
// the platform names a kind here, and a command of a project asks for it by name: `mise run workers node-test`.
//
// Every number is a first estimate, from what such a process is known to take and not from a measure of ours. This
// file is where a measured number replaces a guess: the peak memory of one worker, on the smallest machine that we
// run on, rounded up. Too low and the kernel kills the job; too high and CPUs stand idle.
import type { Cost } from "./machine.ts";

/** A cost with the reason for its numbers, in one line. */
interface Estimate extends Cost {
    why: string;
}

export const costs = {
    check: { cpu: 1, memory: 400, why: "one `check:<name>` beside the others: one process each, and the largest we know is the TypeScript compiler on a project of our size" },
    "node-test": { cpu: 1, memory: 500, why: "one test file is one Node process, with the programs that a test starts: `node --test --test-concurrency=<n>`" },
    "php-test": { cpu: 1, memory: 256, why: "one PHP process of a test runner, at twice the `memory_limit` that PHP sets by default: `paratest --processes <n>`" },
    tofu: { cpu: 1, memory: 700, why: "one OpenTofu on one folder, with a process for each provider: for a command that plans several folders side by side" },
    "measure-pages": { cpu: 2, memory: 1200, max: 1, why: "one Chrome under Lighthouse. One at a time: a page measured beside other work is measured slower than it is" },
} satisfies Record<string, Estimate>;

/** A kind of work that the platform knows the cost of. */
export type Kind = keyof typeof costs;

export const isKind = (name: string): name is Kind => Object.hasOwn(costs, name);

/**
 * The tools that are given no number here, each with the reason: the tool reads the machine itself, limits and all,
 * or its number is not about the machine. Wrapping one of them would be a second opinion to keep true.
 */
export const leftToTheTool: Record<string, string> = {
    codeql: "the CodeQL action sets `threads` and `ram` from the machine and from the limits of its group, `cpu.max`, `cpuset.cpus.effective` and `memory.max` (getThreadsFlagValue and getTotalMemoryBytes in src/util.ts of github/codeql-action)",
    go: "since Go 1.25, \"if the CPU bandwidth limit is lower than the number of logical CPUs available, GOMAXPROCS will default to the lower limit\" (https://go.dev/doc/go1.25), and `go build` and `go test` start that many",
    bazel: "Bazel divides the machine by the resources that each action declares, which is the model of this table: `--local_resources` (https://bazel.build/reference/command-line-reference#flag--local_resources)",
    "tofu-parallelism": "`-parallelism=n` of OpenTofu limits \"the number of concurrent operations\" inside one run, 10 by default (https://opentofu.org/docs/cli/commands/plan/): they are calls to a service that wait for the network, and the number is about what that service bears, not about this machine",
    npm: "`npm ci` has no number of workers: its `maxsockets`, 15, is \"the maximum number of connections to use per origin\" (https://docs.npmjs.com/cli/v11/using-npm/config#maxsockets), which wait for the network",
    composer: "Composer downloads 12 files and starts 10 processes at a time at most (COMPOSER_MAX_PARALLEL_HTTP, COMPOSER_MAX_PARALLEL_PROCESSES, https://getcomposer.org/doc/03-cli.md): they are downloads and `git` fetching a package, which wait for the network",
    "mise-install": "mise installs 8 tools at a time (`jobs`, https://mise.jdx.dev/configuration/settings.html#jobs): they are downloads, and it runs before Node is there to ask",
};
