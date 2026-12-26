#!/usr/bin/env bash
# Proves the bootstrap and the acceptance tests for real, in a throwaway node on this computer (vm.sh), and
# throws the node away. One command, about half an hour, most of it downloads:
#
#   runner-node/throwaway/prove.sh <folder>
#
# <folder> is new or empty; with KEEP=1 the guest stays up at the end, for a look (vm.sh <folder> down ends it).
# With FROM=<release tag> it proves an UPGRADE: the guest is first prepared with that release, as a node that
# exists is, and given a registration; then every step below runs on top of it. The storage, the database of GARM
# and the registration must be the same ones at the end.
# It proves the commit that is checked out: commit first. The steps are the groups of ACCEPTANCE.md, in order.
#
# It stays a shell script, like vm.sh: each line is the command line of another program (ssh, scp, qemu, git) with
# a command for the shell of the guest inside it. In TypeScript every line would be the same words in a spawn.
#
# The guest has 8 GB, less than a node. So it declares 2 slots of 2 GiB, both with a VM that waits for a job, in
# place of 3 of 3.5 GiB: the one way in which this differs from what a node gets. Such a VM is smaller than the
# inherited checks need, and its jobs run none of them: the overrides say so with runner_node_vm_memory_least_mib,
# or the apply would refuse the size.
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
# One value of pins.yml.
pin() { sed -n "s/^runner_node_$1: \"\{0,1\}\([^\"]*\)\"\{0,1\}\$/\1/p" "$source_checkout/runner-node/pins.yml"; }
# What a test file of Node said: each test, then the totals. Read without colours.
results() { grep -E '^ *(✔|✖|﹣) |^ℹ (tests|pass|fail|skipped) ' "$1"; }
passed() { grep -qx 'ℹ fail 0' "$1" && ! grep -qx 'ℹ pass 0' "$1"; }

[ -z "$(git -C "$source_checkout" status --porcelain -- runner-node)" ] || fail "runner-node has changes that are not committed: the guest would get the commit, not the files"

trap '[ "${KEEP:-}" = 1 ] || vm down' EXIT
vm up
from="${FROM:-}"
commit="$(vm push "$source_checkout" ${from:+"$from"})"
vm run "git -C /tmp/platform.git show $commit:runner-node/bootstrap.sh > /tmp/bootstrap.sh"
# A node that exists goes from one release tag to the next: in an upgrade the commit is applied by a tag too.
version="$commit"
if [ -n "$from" ]; then
    version="v998.0.0"
    vm run "git -C /tmp/platform.git tag $version $commit"
fi
bootstrap() { vm sudo "RUNNER_NODE_REPOSITORY=file:///tmp/platform.git bash /tmp/bootstrap.sh $version ${1:-}"; }
tests="/var/lib/runner-node/checkout/runner-node/acceptance"

said "the secrets of the admin, and the size that fits a guest of 8 GB"
vm sudo "umask 077; mkdir -p /etc/runner-node/secrets; cd /etc/runner-node/secrets; openssl rand -hex 16 > database-passphrase; openssl rand -hex 32 > jwt-secret; openssl rand -hex 16 > admin-password"
vm sudo "printf 'runner_node_slots: 2\nrunner_node_idle_vms: 2\nrunner_node_vm_memory_mib: 2048\nrunner_node_vm_memory_least_mib: 2048\nrunner_node_zfs_arc_max_mib: 512\n' > /etc/runner-node/overrides.yml"

# What must be the same node after an upgrade: the storage and its recorded size, the database of GARM (its
# controller has one identity for life) and what was registered in it.
kept() { vm sudo "cat /var/lib/runner-node/storage.json /var/lib/runner-node/pool-guid; zpool get -Hp -o value guid jobs; garm-cli controller show | grep -i 'controller id'; garm-cli github endpoint list | grep -c kept-through-the-upgrade"; }
if [ -n "$from" ]; then
    said "before the upgrade: the node is prepared with the release $from, and gets a registration"
    vm run "git -C /tmp/platform.git show $from:runner-node/bootstrap.sh > /tmp/bootstrap-$from.sh"
    vm sudo "RUNNER_NODE_REPOSITORY=file:///tmp/platform.git bash /tmp/bootstrap-$from.sh $from" >"$log-from-apply.log" 2>&1 || fail "the apply of $from stopped: $log-from-apply.log"
    recap "$log-from-apply.log"
    [ "$(count "$log-from-apply.log" failed)" = 0 ] || fail "the apply of $from"
    vm sudo "garm-cli github endpoint create --name kept-through-the-upgrade --description 'A registration made before the upgrade' --base-url https://github.example --api-base-url https://api.github.example --upload-url https://uploads.github.example" >/dev/null || fail "the registration before the upgrade"
    kept >"$log-kept-before.log" || fail "the node of $from could not be read"
    vm sudo "incus image info --project jobs job" | grep -E '^Size|runner-agent'
fi

# What an apply writes on a node: the files it downloads, declares and installs, each with its size and its time.
written() { vm sudo "find /var/cache/runner-node /etc/runner-node /usr/local/lib/runner-node -type f -printf '%p %s %T@\\n' 2>/dev/null | sort | sha256sum"; }

said "A1: a dry run ${from:+on the node of $from }shows what would change, and changes nothing"
before_dry_run="$(written)"
bootstrap --check >"$log-a1-dry-run.log" 2>&1 || fail "the dry run stopped: $log-a1-dry-run.log"
recap "$log-a1-dry-run.log"
[ "$(count "$log-a1-dry-run.log" failed)" = 0 ] && [ "$(count "$log-a1-dry-run.log" changed)" -gt 0 ] || fail "A1"
if [ -z "$from" ]; then
    vm run "! command -v incus && ! command -v garm && ! command -v node && ! test -e /etc/garm" >/dev/null || fail "A1: the dry run installed something"
else
    [ "$(written)" = "$before_dry_run" ] || fail "A1: the dry run changed something"
fi

said "the tests of the host side fail before the apply: they can fail"
# A clean machine has no Node. For this one step the pinned Node goes to /tmp of the guest, with its checksum,
# where no later step finds it.
node="node-v$(pin node_version)-linux-x64"
vm run "cd /tmp && curl -fsSL --retry 10 --retry-delay 20 -O https://nodejs.org/dist/v$(pin node_version)/$node.tar.xz && echo '$(pin node_sha256)  $node.tar.xz' | sha256sum --check --strict --quiet && tar -xJf $node.tar.xz $node/bin/node"
vm sudo "NO_COLOR=1 /tmp/$node/bin/node $tests/host_side.ts" >"$log-host-side-before.log" 2>&1 && fail "host_side.ts passed before the apply"
results "$log-host-side-before.log" | tail -n 4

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

if [ -n "$from" ]; then
    said "the upgrade kept the storage, its recorded size, the database of GARM and the registration"
    kept >"$log-kept-after.log" || fail "the node could not be read after the upgrade"
    cat "$log-kept-after.log"
    cmp "$log-kept-before.log" "$log-kept-after.log" || fail "the upgrade from $from changed what it must keep: $log-kept-before.log, $log-kept-after.log"
fi

said "the rules that need no node, from their fixtures"
vm run "NO_COLOR=1 node $tests/unit.test.ts" >"$log-unit.log" 2>&1 || { results "$log-unit.log"; fail "unit.test.ts: $log-unit.log"; }
results "$log-unit.log"
passed "$log-unit.log" || fail "unit.test.ts"

said "B: the host side"
vm sudo "NO_COLOR=1 node $tests/host_side.ts" >"$log-b-host-side.log" 2>&1 || { results "$log-b-host-side.log"; fail "host_side.ts: $log-b-host-side.log"; }
results "$log-b-host-side.log"
passed "$log-b-host-side.log" || fail "host_side.ts"
vm sudo "incus image info --project jobs job" | grep -E '^Size|runner-agent|base-serial|docker:'

said "C and D: from a job of the fake GitHub to no VM, with the job side inside the VMs"
vm sudo "NO_COLOR=1 node $tests/github_side.ts" >"$log-cd-github-side.log" 2>&1 || { results "$log-cd-github-side.log"; fail "github_side.ts: $log-cd-github-side.log"; }
grep -E '^--- |^the fake answered|^the cache of the node gave' "$log-cd-github-side.log"
results "$log-cd-github-side.log"
passed "$log-cd-github-side.log" || fail "github_side.ts"

said "everything passed for commit $commit${from:+, as an upgrade from $from}; the logs are $log-*.log"
