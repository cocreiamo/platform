import { required } from "../../lib/inputs.ts";
import { task } from "../../lib/task.ts";
import { keep } from "./built-files.ts";

await task(() => {
    const { FOLDERS, PROJECT, OUT } = required(["FOLDERS", "PROJECT", "OUT"]);
    keep(JSON.parse(FOLDERS) as Record<string, string>, PROJECT, OUT);
});
