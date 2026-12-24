// How a task reaches the hosting of a website: its address, the key of the organization, and nothing left behind.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { required } from "./inputs.ts";
import { run, type RunOptions } from "./run.ts";
import { Failure } from "./task.ts";
import { tool } from "./tool.ts";

/** Quotes a value for the shell of the server: ssh has no other way to pass it. */
export const quote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

export interface Server { host: string; port: string; user: string; path: string }

/** Reads where the site lives, written as ssh://user@host:port/folder/of/wordpress. */
export function readAddress(address: string): Server {
    const url = URL.canParse(address) ? new URL(address) : undefined;
    const [user, host, path] = [url?.username, url?.hostname, url?.pathname.replace(/\/+$/, "")].map((part) => decodeURIComponent(part ?? ""));
    if (url?.protocol !== "ssh:" || !user || !host || !path || url.password) throw new Failure("Write the address of the site as ssh://user@host:port/folder/of/wordpress");
    if (/\s/.test(user + host)) throw new Failure("The user and the host hold no spaces or line breaks");
    return { host, port: url.port || "22", user, path };
}

/** The settings of ssh: only this server, only this key, only the host key known in advance. */
export function sshSettings(folder: string, { host, port, user }: Server): string {
    return [
        "Host wordpress",
        `  HostName ${host}`,
        `  Port ${port}`,
        `  User ${user}`,
        `  IdentityFile ${join(folder, "key")}`,
        "  IdentitiesOnly yes",
        "  BatchMode yes",
        "  HostKeyAlias wordpress",
        `  UserKnownHostsFile ${join(folder, "known_hosts")}`,
        "  StrictHostKeyChecking yes",
        "  ServerAliveInterval 30",
        "",
    ].join("\n");
}

export interface Hosting {
    /** The name of the repository of the site. */
    name: string;
    server: Server;
    /** A folder only this user can read. It always has the same path: restic looks there for the files it already stored. */
    folder: string;
    sshSettings: string;
    /** The ssh of the platform, by its path, for a program that must start it itself. */
    ssh: string;
    /** Runs a command in the shell of the server, from the home folder. */
    remote(command: string, options?: RunOptions): ReturnType<typeof run>;
    /** Copies between here and the server, where a path on the server starts with `wordpress:`. */
    copy(args: string[], options?: RunOptions): ReturnType<typeof run>;
}

/** Prepares the connection to the hosting and removes every trace of it at the end. */
export async function withHosting(body: (hosting: Hosting) => Promise<void>): Promise<void> {
    const given = required(["WEBSITE_ADDRESS", "WEBSITE_HOST_KEY", "GITHUB_REPOSITORY"]);
    const { WEBSITE_HOSTING_SSH_KEY } = required(["WEBSITE_HOSTING_SSH_KEY"], process.env, "Give the repository access to this secret of the organization");
    const server = readAddress(given.WEBSITE_ADDRESS);
    // rsync and ssh are tools of the platform, at the version and with the checksums of its mise.lock. The programs
    // that ssh starts on the server are of the server.
    const rsync = tool("rsync", "conda:rsync");
    const ssh = tool("ssh", "conda:openssh");
    const folder = join(process.env.RUNNER_TEMP ?? tmpdir(), "website-hosting");
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { mode: 0o700 });
    try {
        const settings = join(folder, "ssh-settings");
        writeFileSync(join(folder, "key"), `${WEBSITE_HOSTING_SSH_KEY.trim()}\n`, { mode: 0o600 });
        writeFileSync(join(folder, "known_hosts"), `wordpress ${given.WEBSITE_HOST_KEY.trim()}\n`, { mode: 0o600 });
        writeFileSync(settings, sshSettings(folder, server), { mode: 0o600 });
        await body({
            name: given.GITHUB_REPOSITORY.split("/").at(-1) ?? "",
            server,
            folder,
            sshSettings: settings,
            ssh,
            remote: (command, options) => run(ssh, ["-F", settings, "wordpress", command], options),
            copy: (args, options) => run(rsync, ["--compress", `--rsh=${ssh} -F ${settings}`, ...args], options),
        });
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}

/** One step of the log, which GitHub shows closed. */
export async function step(title: string, body: () => void | Promise<void>): Promise<void> {
    console.log(`::group::${title}`);
    try {
        await body();
    } finally {
        console.log("::endgroup::");
    }
}
