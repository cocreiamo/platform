#!/usr/bin/env node
//MISE description="The repository has the shape that cocreiamo/template gave it: its files, and one release of the platform in the two places that name it"
// The shape is in ../../shape.ts, with the reasons. This file comes from the release that the repository follows,
// with the whole platform beside it, so the originals it compares are those of that release.
import { realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { lostShape } from "../../shape.ts";
import { Failure, task } from "../../../lib/task.ts";

await task(() => {
    const platform = realpathSync(join(import.meta.dirname, "../../.."));
    const repository = realpathSync(".");
    // The platform holds the shape and follows no release of itself: it has no pin to keep.
    if (`${platform}${sep}`.startsWith(`${repository}${sep}`)) return;
    const losses = lostShape(repository, platform);
    if (losses.length > 0) throw new Failure(["This repository has lost its shape:", ...losses].join("\n"));
});
