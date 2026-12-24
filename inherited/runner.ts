// Where a job runs. It is decided here and nowhere else: a job of a public repository runs on a runner of GitHub,
// always; a job of a private repository runs on our own runner when the organization has one, and on a runner of
// GitHub when it has none. No repository chooses for itself: every `runs-on` is one of the two lines below.
//
// The runner of the organization is named by one variable of the organization, RUNNER_OF_PRIVATE_REPOSITORIES: one
// label, which GitHub shows to its private repositories alone. Without the variable every job runs at GitHub: the day
// our runner is gone, taking the variable away brings every job back. cocreiamo/organization sets it, with the group
// of the runner, which no public repository can use.
//
// A machine of ours is trusted less than one that GitHub makes for one job and throws away. So it gets the jobs that
// hold what the code of a project may hold, the build cache, and nothing more: a job that asks a credential broker
// for anything else, or that reads a stored secret, says `ubuntu-24.04` and stays at GitHub, in a private repository
// too. The brokers refuse it anywhere else. runner.test.ts holds this for every job of every workflow here.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The variable of the organization that names our runner by its label. Not set: there is none. */
export const variable = "RUNNER_OF_PRIVATE_REPOSITORIES";

/** A runner that GitHub makes for one job. */
export const ofGitHub = "ubuntu-24.04";

/**
 * Ours for a private repository, when the organization has one; of GitHub otherwise. A public repository never gets
 * past the first word, whatever the variable says.
 */
export const ofTheOrganization = `\${{ github.event.repository.private && vars.${variable} || '${ofGitHub}' }}`;

/** What may follow a value on its line: nothing, a comment, or the next field of a mapping written on one line. */
const end = String.raw`\s*(?:$|#|,|\})`;
const quoted = (value: string, quotes: string) => `(?:${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}|${[...quotes].map((quote) => `${quote}${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${quote}`).join("|")})`;
const allowed = new RegExp(`^(?:${quoted(ofGitHub, `"'`)}|${quoted(ofTheOrganization, '"')})${end}`);

/**
 * The lines of the workflows of a repository that choose a runner of their own. It reads lines, as hermetic.ts does:
 * a `runs-on` whose value is not on its line is refused, since nothing here can say what it is.
 */
export function ownRunners(repository: string): string[] {
    const losses: string[] = [];
    const folder = join(repository, ".github/workflows");
    for (const name of existsSync(folder) ? readdirSync(folder).sort() : []) {
        if (!/\.ya?ml$/.test(name)) continue;
        readFileSync(join(folder, name), "utf8").split("\n").forEach((line, index) => {
            if (line.trimStart().startsWith("#")) return;
            for (const found of line.matchAll(/(?:^|[\s{,])["']?runs-on["']?:(.*)$/g)) {
                const value = found[1]!.trim();
                if (allowed.test(value)) continue;
                losses.push(`.github/workflows/${name}:${index + 1}: \`runs-on: ${value}\` chooses a runner of its own: write \`runs-on: ${ofGitHub}\`, or the line of the platform, which gives a private repository the runner of the organization: \`runs-on: ${ofTheOrganization}\``);
            }
        });
    }
    return losses;
}
