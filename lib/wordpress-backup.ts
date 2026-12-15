import { join } from "node:path";
import { Failure } from "./task.ts";

/** Quotes a value for the shell of the server: ssh has no other way to pass it. */
export const quote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

/** The settings of ssh: only this server, only this key, only the host key known in advance. */
export function sshSettings(folder: string, server: { host: string; port: string; user: string }): string {
    for (const value of Object.values(server)) if (/\s/.test(value)) throw new Failure("The host, the port and the user of the site hold no spaces or line breaks");
    return [
        "Host wordpress",
        `  HostName ${server.host}`,
        `  Port ${server.port}`,
        `  User ${server.user}`,
        `  IdentityFile ${join(folder, "key")}`,
        "  IdentitiesOnly yes",
        "  BatchMode yes",
        `  UserKnownHostsFile ${join(folder, "known_hosts")}`,
        "  StrictHostKeyChecking yes",
        "  ServerAliveInterval 30",
        "",
    ].join("\n");
}

export const exportDatabase = (path: string): string =>
    `cd ${quote(path)} && wp db export - --single-transaction --quick --default-character-set=utf8mb4 --skip-plugins --skip-themes`;

/** mysqldump writes this line only when the export is whole. */
export const isWhole = (end: string): boolean => end.trimEnd().split("\n").slice(-5).some((line) => line.startsWith("-- Dump completed"));
