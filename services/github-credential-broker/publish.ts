// publish-github-credential-broker.yml calls it. A person can too, signed in with `wrangler login`.
// It uploads the code and the settings of wrangler.jsonc and nothing else: the id and the key of the GitHub App are
// secrets of the Worker, which a deploy keeps as long as the settings name no variable like them.
import { withFreshToken } from "../fresh-token.ts";
import { run } from "../../lib/run.ts";
import { task } from "../../lib/task.ts";
import { WRANGLER } from "../../lib/wrangler.ts";

await task(() => withFreshToken(() => void run(WRANGLER, ["deploy", "--config", "services/github-credential-broker/wrangler.jsonc"])));
