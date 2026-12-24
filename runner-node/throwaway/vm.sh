#!/usr/bin/env bash
# A throwaway node on this computer: the official Ubuntu cloud image under QEMU/KVM, as an ordinary user.
# It stands in for the real node so that the bootstrap and the acceptance tests run for real and touch nothing.
#
#   vm.sh <folder> up            download and verify the image, make the disk, boot, wait for SSH
#   vm.sh <folder> run <command> run a command in the guest as the admin user
#   vm.sh <folder> sudo <command> run a command in the guest as root, giving sudo its password as a person would
#   vm.sh <folder> push <path> [<tag>]  copy the commit that is checked out here into the guest, as a git
#                                repository, and a release tag with it
#   vm.sh <folder> down          stop the guest and delete its disk; the verified image is kept
#
# <folder> must be new or empty the first time: the image, the disk and the key live there and nowhere else.
# Nothing is installed on this computer. It needs qemu-system-x86_64, qemu-img, xorriso, ssh, node and access to
# /dev/kvm.
set -euo pipefail

release="26.04"
image="ubuntu-${release}-server-cloudimg-amd64.img"
image_url="https://cloud-images.ubuntu.com/releases/${release}/release"
memory_mib="${THROWAWAY_MEMORY_MIB:-8192}"
cpus="${THROWAWAY_CPUS:-8}"
disk="60G"
admin="nodeadmin"
# The password of the admin of the throwaway guest. It opens nothing else: the guest listens on 127.0.0.1 alone.
password="throwaway"

fail() { echo "throwaway: $*" >&2; exit 1; }

[ $# -ge 2 ] || fail "usage: vm.sh <folder> up|run|sudo|push|down"
folder="$(mkdir -p "$1" && cd "$1" && pwd)"
verb="$2"
shift 2

ssh_options=(-i "$folder/key" -o IdentitiesOnly=yes -o IdentityAgent=none -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=10)
port() { cat "$folder/port"; }
in_guest() { ssh "${ssh_options[@]}" -p "$(port)" "$admin@127.0.0.1" "$@"; }

needs() {
    local missing=()
    for program in qemu-system-x86_64 qemu-img xorriso ssh ssh-keygen curl sha256sum node; do
        command -v "$program" >/dev/null || missing+=("$program")
    done
    [ ${#missing[@]} -eq 0 ] || fail "missing on this computer: ${missing[*]}"
    [ -r /dev/kvm ] && [ -w /dev/kvm ] || fail "/dev/kvm is not usable by $(id -un): add the user to the group kvm"
    local nested=""
    for module in kvm_amd kvm_intel; do
        [ -r "/sys/module/$module/parameters/nested" ] && nested="$(cat "/sys/module/$module/parameters/nested")"
    done
    case "$nested" in
        1 | Y) ;;
        *) fail "nested virtualization is off on this computer (kvm_amd or kvm_intel, parameter nested): the job VMs of the guest could not start" ;;
    esac
}

fetch_image() {
    mkdir -p "$folder/image"
    curl -fsSL --retry 10 --retry-delay 20 -o "$folder/image/SHA256SUMS" "$image_url/SHA256SUMS"
    [ -f "$folder/image/$image" ] || curl -fL --retry 10 --retry-delay 20 -C - -o "$folder/image/$image" "$image_url/$image"
    (cd "$folder/image" && grep " \*$image\$" SHA256SUMS | sha256sum --check --strict -) || fail "the image does not match the published SHA256SUMS"
}

up() {
    needs
    [ ! -f "$folder/qemu.pid" ] || fail "a guest of $folder is already up: vm.sh $folder down"
    fetch_image
    qemu-img create -q -f qcow2 -F qcow2 -b "$folder/image/$image" "$folder/disk.qcow2" "$disk"
    ssh-keygen -q -t ed25519 -N "" -C throwaway -f "$folder/key"
    mkdir -p "$folder/seed"
    printf 'instance-id: throwaway-%s\nlocal-hostname: throwaway-node\n' "$(date +%s)" >"$folder/seed/meta-data"
    cat >"$folder/seed/user-data" <<USERDATA
#cloud-config
# The admin of the real node signs in as an ordinary user with sudo and a password. So does this one.
users:
  - name: $admin
    groups: [sudo]
    shell: /bin/bash
    lock_passwd: false
    plain_text_passwd: $password
    ssh_authorized_keys:
      - $(cat "$folder/key.pub")
ssh_pwauth: false
USERDATA
    xorriso -as mkisofs -quiet -volid cidata -joliet -rock -o "$folder/seed.iso" "$folder/seed/user-data" "$folder/seed/meta-data"

    # A free port of this computer for the SSH of the guest, on the loopback alone.
    node --eval 'const server = require("node:net").createServer().listen(0, "127.0.0.1", () => { console.log(server.address().port); server.close(); });' >"$folder/port"
    qemu-system-x86_64 \
        -enable-kvm -cpu host -smp "$cpus" -m "$memory_mib" \
        -drive "file=$folder/disk.qcow2,if=virtio,discard=unmap" \
        -drive "file=$folder/seed.iso,if=virtio,media=cdrom,readonly=on" \
        -netdev "user,id=net0,hostfwd=tcp:127.0.0.1:$(port)-:22" -device virtio-net-pci,netdev=net0 \
        -device virtio-rng-pci \
        -display none -serial "file:$folder/console.log" \
        -pidfile "$folder/qemu.pid" -daemonize

    echo "throwaway: booting, SSH on 127.0.0.1:$(port)"
    for _ in $(seq 1 90); do
        if in_guest "cloud-init status --wait >/dev/null 2>&1; test -e /dev/kvm" 2>/dev/null; then
            in_guest "printf 'throwaway: up, %s, kernel %s, /dev/kvm present\n' \"\$(. /etc/os-release && echo \"\$PRETTY_NAME\")\" \"\$(uname -r)\""
            return 0
        fi
        sleep 5
    done
    fail "the guest did not answer on SSH with /dev/kvm in 450 seconds: see $folder/console.log"
}

push() {
    # The commit that is checked out, as a bare repository in the guest: what ansible-pull would fetch from GitHub.
    # A second word names a release tag to carry too: the version that a node has before an upgrade.
    local source="${1:?push needs the path of a checkout}"
    local bundle="$folder/platform.bundle"
    git -C "$source" bundle create -q "$bundle" HEAD ${2:+"refs/tags/$2"}
    scp -q "${ssh_options[@]}" -P "$(port)" "$bundle" "$admin@127.0.0.1:/tmp/platform.bundle"
    in_guest "rm -rf /tmp/platform.git && git init -q --bare /tmp/platform.git"
    # A checkout with a cut history gives a bundle with the same cut: the copy in the guest must know where, before
    # it takes the commits.
    local shallow
    shallow="$(git -C "$source" rev-parse --path-format=absolute --git-common-dir)/shallow"
    if [ -s "$shallow" ]; then
        scp -q "${ssh_options[@]}" -P "$(port)" "$shallow" "$admin@127.0.0.1:/tmp/platform.git/shallow"
    fi
    # On a branch, as at GitHub: a later fetch then finds a commit that was pushed after the first one.
    in_guest "git -C /tmp/platform.git fetch -q /tmp/platform.bundle HEAD:refs/heads/pushed ${2:+refs/tags/$2:refs/tags/$2} && git -C /tmp/platform.git symbolic-ref HEAD refs/heads/pushed"
    in_guest "git -C /tmp/platform.git rev-parse HEAD"
}

down() {
    if [ -f "$folder/qemu.pid" ]; then
        local pid
        pid="$(cat "$folder/qemu.pid")"
        # Only the QEMU that this script started: its command line names the disk of this folder.
        if grep -qa "$folder/disk.qcow2" "/proc/$pid/cmdline" 2>/dev/null; then
            kill "$pid"
            for _ in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
        fi
    fi
    rm -rf "$folder/qemu.pid" "$folder/disk.qcow2" "$folder/seed" "$folder/seed.iso" "$folder/key" "$folder/key.pub" "$folder/port" "$folder/console.log" "$folder/platform.bundle"
    echo "throwaway: down; kept $folder/image"
}

case "$verb" in
    up) up ;;
    run) in_guest "$@" ;;
    sudo) printf '%s\n' "$password" | in_guest "sudo -S -p '' bash -c $(printf '%q' "$*")" ;;
    push) push "$@" ;;
    down) down ;;
    *) fail "unknown verb: $verb" ;;
esac
