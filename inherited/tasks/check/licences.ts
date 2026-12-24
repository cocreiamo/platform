#!/usr/bin/env node
//MISE description="Every file has a licence, as the REUSE specification asks"
// reuse is a tool of the platform, as the tools of the other commands: mise.lock of the platform records it, with the
// hash of every package it is made of in .mise/locks/pipx-reuse, and a package that changes no longer installs.
//
// To read a file reuse must know its encoding. By itself it asks python-magic first, which opens libmagic, a library
// of the machine (the package `file`): a small runner has none, and two machines may have two versions that read
// one file in two ways. So the tool is locked with charset-normalizer, which is Python alone, and reuse is told to
// use it on every machine: with REUSE_ENCODING_MODULE it imports that module and no other (reuse/extract.py).
import { run } from "../../../lib/run.ts";
import { task } from "../../../lib/task.ts";
import { tool } from "../../../lib/tool.ts";

await task(() => {
    run(tool("reuse", "pipx:reuse"), ["lint"], { env: { REUSE_ENCODING_MODULE: "charset_normalizer" } });
});
