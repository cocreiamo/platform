#!/usr/bin/env bash
# Deploys the tagging server of one site to Cloudflare. A site calls it through the workflow
# serve-tag-manager-from-site-subdomain.yml; the first time it is run by hand, to create the Worker and its domains.
#   ./deploy.sh <worker name> <tagging hostname> <preview hostname>
# CLOUDFLARE_ACCOUNT_ID names the account. The container configuration of the site
# is read from standard input when it is given, and kept as a secret of the Worker;
# without it the secret already there stays.
set -euo pipefail
cd "$(dirname "$0")"
[ $# -eq 3 ] || { echo "usage: $0 <worker name> <tagging hostname> <preview hostname>" >&2; exit 2; }
name=$1 tagging=$2 preview=$3
: "${CLOUDFLARE_ACCOUNT_ID:?set CLOUDFLARE_ACCOUNT_ID to the account that serves the site}"
config="wrangler.$name.jsonc"
# KEEP_DOMAINS leaves the domains as they are: the token of the workflow cannot change them.
routes="\"routes\": [
    ${TAGGING_ROUTE_DISABLED:+//} { \"pattern\": \"$tagging\", \"custom_domain\": true },
    { \"pattern\": \"$preview\", \"custom_domain\": true }
  ],"
[ -z "${KEEP_DOMAINS:-}" ] || routes=""
cat > "$config" <<JSON
{
  "name": "$name",
  "main": "src/index.ts",
  "compatibility_date": "2026-12-15",
  "observability": { "enabled": true },
  "workers_dev": true,
  $routes
  "vars": { "PREVIEW_HOSTNAME": "$preview", "IDLE_SECONDS_BEFORE_SLEEP": "3" },
  "containers": [
    { "class_name": "TaggingServer", "scheduling_policy": "durable_object", "images": { "base": { "dockerfile": "./Dockerfile" } } },
    { "class_name": "PreviewServer", "scheduling_policy": "durable_object", "images": { "base": { "dockerfile": "./Dockerfile" } } }
  ],
  "durable_objects": {
    "bindings": [
      { "name": "TAGGING", "class_name": "TaggingServer" },
      { "name": "PREVIEW", "class_name": "PreviewServer" }
    ]
  },
  "exports": {
    "TaggingServer": { "type": "durable-object", "storage": "sqlite" },
    "PreviewServer": { "type": "durable-object", "storage": "sqlite" }
  }
}
JSON
# Read before deploying, so that an empty input never replaces the secret already there.
container_config=""
if [ ! -t 0 ]; then container_config=$(cat); fi
npx wrangler deploy -c "$config"
if [ -n "$container_config" ]; then
    printf '%s' "$container_config" | npx wrangler secret put CONTAINER_CONFIG -c "$config"
fi
