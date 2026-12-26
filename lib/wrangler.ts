// How a command reaches Cloudflare with wrangler: the one place that says where the program is.
/**
 * The wrangler that package-lock.json pins, by its path from the root of the platform, where every command runs:
 * never the one that a machine happens to have, and never one that `npx` would download.
 */
export const WRANGLER = "node_modules/.bin/wrangler";
