// What was declared for the node: the defaults of the role, the pins, what a job VM must give to the inherited
// checks, and the overrides of the admin if any.
//
// The tests compare the node with this, so they read the same four files that the apply reads, in the same order.
// Node reads no YAML by itself, and the node installs no package for it. The four files are flat on purpose: a name
// and a value, or a name and a list of values. This reads exactly that and refuses everything else, so a file that
// grows a shape it does not know stops the tests instead of being half read. declared.test.ts, in the repository,
// compares it with a real YAML parser on the real files.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Value = string | number | boolean | (string | number | boolean)[];

const OVERRIDES = "/etc/runner-node/overrides.yml";
const PREFIX = "runner_node_";

function scalar(text: string, where: string): string | number | boolean {
    if (/^-?\d+$/.test(text)) return Number(text);
    if (text === "true" || text === "false") return text === "true";
    const quoted = /^"([^"\\]*)"$/.exec(text) ?? /^'([^']*)'$/.exec(text);
    if (quoted) return quoted[1]!;
    // A bare word. Anything that YAML would read as more than a word is refused.
    if (!/^[A-Za-z0-9_./:@-]+( [A-Za-z0-9_./:@-]+)*$/.test(text) || /^(null|yes|no|on|off|~)$/i.test(text) || /^-?\d*\.\d+$/.test(text)) throw new Error(`${where}: not a plain value: ${text}`);
    return text;
}

/** A flat YAML file: `name: value`, or `name:` and then `  - value` lines. Comments are whole lines. */
export function flatYaml(text: string, file: string): Record<string, Value> {
    const values: Record<string, Value> = {};
    let list: (string | number | boolean)[] | undefined;
    text.split("\n").forEach((line, index) => {
        const where = `${file}:${index + 1}`;
        if (line.trim() === "" || line.trimStart().startsWith("#")) return;
        const item = /^ {2}- (.+)$/.exec(line);
        if (item) {
            if (!list) throw new Error(`${where}: a list item under no name`);
            list.push(scalar(item[1]!.trim(), where));
            return;
        }
        const named = /^([a-z][a-z0-9_]*):(?: (.+))?$/.exec(line);
        if (!named) throw new Error(`${where}: neither "name: value" nor "  - value": ${line}`);
        if (named[1]! in values) throw new Error(`${where}: ${named[1]} is named twice`);
        list = named[2] === undefined ? [] : undefined;
        values[named[1]!] = list ?? scalar(named[2]!.trim(), where);
    });
    return values;
}

/** The values of the role without their prefix: `slots`, `garm_port`, `agent_version`. */
export function declared(overrides: string = OVERRIDES): Record<string, any> {
    const values: Record<string, Value> = {};
    for (const file of [join(import.meta.dirname, "..", "roles", "runner_node", "defaults", "main.yml"), join(import.meta.dirname, "..", "pins.yml"), join(import.meta.dirname, "..", "job-needs.yml"), overrides]) {
        if (file === overrides && !existsSync(file)) continue;
        Object.assign(values, flatYaml(readFileSync(file, "utf8"), file));
    }
    const unknown = Object.keys(values).filter((name) => !name.startsWith(PREFIX));
    if (unknown.length > 0) throw new Error(`declared: names that are not of the role: ${unknown.join(", ")}`);
    return Object.fromEntries(Object.entries(values).map(([name, value]) => [name.slice(PREFIX.length), value]));
}
