#!/usr/bin/env bash
# Proves the bootstrap and the acceptance tests for real, in a throwaway node on this computer (vm.sh), and
# throws the node away. One command, about half an hour, most of it downloads:
#
#   runner-node/throwaway/prove.sh <folder>
#
# <folder> is new or empty; with KEEP=1 the guest stays up at the end, for a look (vm.sh <folder> down ends it).
# It proves the commit that is checked out: commit first. The steps are the groups of ACCEPTANCE.md, in order.
#
# The guest has 8 GB, less than a node. So it declares 2 slots of 2 GiB in place of 3 of 3.5: the one way in
# which this differs from what a node gets.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
source_checkout="$(git -C "$here" rev-parse --show-toplevel)"
folder="${1:?usage: prove.sh <folder>}"
vm() { "$here/vm.sh" "$folder" "$@"; }
log="$folder/prove"

said() { printf '\nprove: %s\n' "$*"; }
fail() { printf 'prove: FAILED: %s\n' "$*" >&2; exit 1; }
# The last line of an Ansible run: "localhost : ok=.. changed=.. unreachable=.. failed=..".
recap() { grep -E '^localhost +: ok=' "$1" | tail -n 1; }
count() { recap "$1" | grep -oE "$2=[0-9]+" | cut -d= -f2; }

[ -z "$(git -C "$source_checkout" status --porcelain -- runner-node)" ] || fail "runner-node has changes that are not committed: the guest would get the commit, not the files"

trap '[ "${KEEP:-}" = 1 ] || vm down' EXIT
vm up
commit="$(vm push "$source_checkout")"
vm run "git -C /tmp/platform.git show $commit:runner-node/bootstrap.sh > /tmp/bootstrap.sh"
bootstrap() { vm sudo "RUNNER_NODE_REPOSITORY=file:///tmp/platform.git bash /tmp/bootstrap.sh $commit ${1:-}"; }
tests="/var/lib/runner-node/checkout/runner-node/acceptance"

said "the secrets of the admin, and the size that fits a guest of 8 GB"
vm sudo "umask 077; mkdir -p /etc/runner-node/secrets; cd /etc/runner-node/secrets; openssl rand -hex 16 > database-passphrase; openssl rand -hex 32 > jwt-secret; openssl rand -hex 16 > admin-password"
vm sudo "printf 'runner_node_slots: 2\nrunner_node_vm_memory_mib: 2048\nrunner_node_zfs_arc_max_mib: 512\n' > /etc/runner-node/overrides.yml"

said "A1: a dry run on a clean machine shows what would change, and changes nothing"
bootstrap --check >"$log-a1-dry-run.log" 2>&1 || fail "the dry run stopped: $log-a1-dry-run.log"
recap "$log-a1-dry-run.log"
[ "$(count "$log-a1-dry-run.log" failed)" = 0 ] && [ "$(count "$log-a1-dry-run.log" changed)" -gt 0 ] || fail "A1"
vm run "! command -v incus && ! command -v garm && ! test -e /etc/garm" >/dev/null || fail "A1: the dry run installed something"

said "the tests of the host side fail on the clean machine: they can fail"
vm sudo "python3 $tests/host_side.py" >"$log-host-side-before.log" 2>&1 && fail "host_side.py passed before the apply"
tail -n 1 "$log-host-side-before.log"

said "A2: the apply"
bootstrap >"$log-a2-apply.log" 2>&1 || fail "the apply stopped: $log-a2-apply.log"
recap "$log-a2-apply.log"
[ "$(count "$log-a2-apply.log" failed)" = 0 ] || fail "A2"

said "A3: a second apply changes nothing"
bootstrap >"$log-a3-second-apply.log" 2>&1 || fail "the second apply stopped: $log-a3-second-apply.log"
recap "$log-a3-second-apply.log"
[ "$(count "$log-a3-second-apply.log" changed)" = 0 ] && [ "$(count "$log-a3-second-apply.log" failed)" = 0 ] || fail "A3"

said "A4: a dry run after the apply shows no change"
bootstrap --check >"$log-a4-dry-run-after.log" 2>&1 || fail "the dry run stopped: $log-a4-dry-run-after.log"
recap "$log-a4-dry-run-after.log"
[ "$(count "$log-a4-dry-run-after.log" changed)" = 0 ] && [ "$(count "$log-a4-dry-run-after.log" failed)" = 0 ] || fail "A4"

said "the rule of the storage, from its fixture"
vm run "python3 $tests/unit.py" 2>&1 | tee "$log-unit.log" | tail -n 3
grep -qx OK "$log-unit.log" || fail "unit.py"

said "B: the host side"
vm sudo "python3 $tests/host_side.py" >"$log-b-host-side.log" 2>&1 || { grep -E ' \.\.\. (FAIL|ERROR)' "$log-b-host-side.log"; fail "host_side.py: $log-b-host-side.log"; }
grep -E ' \.\.\. |^Ran |^OK' "$log-b-host-side.log"

said "C and D: from a job of the fake GitHub to no VM, with the job side inside the VMs"
vm sudo "python3 $tests/github_side.py" >"$log-cd-github-side.log" 2>&1 || { grep -E ' \.\.\. (FAIL|ERROR)|^AssertionError' "$log-cd-github-side.log"; fail "github_side.py: $log-cd-github-side.log"; }
grep -E ' \.\.\. |^Ran |^OK|^job side|^--- ' "$log-cd-github-side.log"

said "everything passed for commit $commit; the logs are $log-*.log"
