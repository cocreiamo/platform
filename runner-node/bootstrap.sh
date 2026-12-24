#!/usr/bin/env bash
# Prepares this machine as a node of ephemeral runners, or shows what that would change.
#
#   sudo bash bootstrap.sh <version> --check    the dry run: every change it would make, and none made
#   sudo bash bootstrap.sh <version>            the apply; a second one changes nothing
#
# <version> is a release tag of cocreiamo/platform (v1.2.3) or a full commit: the role is taken at that version
# and at no other. README.md beside this file says what the machine must be and which files it must hold first.
#
# It installs Ansible and git from Ubuntu, the dry run too, and then lets `ansible-pull` do everything else.
set -euo pipefail

repository="${RUNNER_NODE_REPOSITORY:-https://github.com/cocreiamo/platform.git}"
checkout="/var/lib/runner-node/checkout"

fail() { echo "bootstrap: $*" >&2; exit 1; }

version="${1:-}"
mode="${2:-}"
[[ "$version" =~ ^(v[0-9]+\.[0-9]+\.[0-9]+|[0-9a-f]{40})$ ]] || fail "give the version first, a release tag (v1.2.3) or a full commit: sudo bash bootstrap.sh <version> [--check]"
[ -z "$mode" ] || [ "$mode" = "--check" ] || fail "the only option is --check, the dry run"
[ $# -le 2 ] || fail "too many arguments: sudo bash bootstrap.sh <version> [--check]"
[ "$(id -u)" -eq 0 ] || fail "run it with sudo: sudo bash bootstrap.sh $version $mode"

if ! command -v ansible-pull >/dev/null || ! command -v git >/dev/null; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update --quiet
    apt-get install --yes --quiet --no-install-recommends ansible-core git
fi

# A checkout that was made at a release tag follows tags alone: a commit is fetched by its name first.
if [[ "$version" =~ ^[0-9a-f]{40}$ ]] && [ -d "$checkout/.git" ]; then
    git -C "$checkout" fetch --quiet --depth 1 "$repository" "$version"
fi

# The role writes the version on the node: the weekly follow compares the newest release with it.
arguments=(--url "$repository" --checkout "$version" --directory "$checkout" --inventory "localhost," --limit localhost --extra-vars "runner_node_version=$version")
[ "$mode" != "--check" ] || arguments+=(--check --diff)

# HOME: the sign-in of root to GARM is kept in the home of root, whoever called sudo.
HOME=/root ANSIBLE_NOCOLOR=1 \
    ansible-pull "${arguments[@]}" runner-node/playbook.yml
