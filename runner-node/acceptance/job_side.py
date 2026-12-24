#!/usr/bin/env python3
"""What a job finds on the capacity: the acceptance tests that run INSIDE a job VM, as the user of the job.

The same file runs in two places: in a VM that GARM made on the node (github_side.py puts it there), and in a real
job (the canary workflow). It needs python3 and nothing else.

    python3 job_side.py --vcpus 4 --memory-mib 3584 --garm-port 9997 --marker write
    python3 job_side.py --vcpus 4 --memory-mib 3584 --garm-port 9997 --marker absent --host-address 192.0.2.10

--marker write leaves a file in HOME and one in /tmp; --marker absent, in the NEXT VM, proves they are not there.
--host-address names one more address of the node to prove unreachable (the node has several; the job sees one).

Every denied address must be REFUSED AT ONCE, not only silent: a silent address could be one that does not exist,
and would prove nothing about the rule.
"""

import argparse
import ctypes
import errno
import fcntl
import mmap
import os
import shutil
import socket
import ssl
import struct
import subprocess
import sys
import time
import unittest
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

MARKERS = [os.path.expanduser("~/.runner-node-acceptance-marker"), "/tmp/runner-node-acceptance-marker"]
OPTIONS = argparse.Namespace()

# What a refusal of the node looks like to connect(): the rule answers TCP with a reset.
REFUSED = {errno.EHOSTUNREACH, errno.ENETUNREACH, errno.ECONNREFUSED, errno.EACCES, errno.EPERM}


def gateway() -> str:
    """The address of the node that the job sees: its default route."""
    with open("/proc/net/route", encoding="ascii") as routes:
        for line in routes.readlines()[1:]:
            fields = line.split()
            if fields[1] == "00000000" and int(fields[3], 16) & 2:
                return socket.inet_ntoa(struct.pack("<L", int(fields[2], 16)))
    raise AssertionError("the VM has no default route: nothing about the network can be proven")


def connect(address: str, port: int, seconds: float = 3.0) -> str:
    """'open', 'refused' (an answer that says no, at once) or 'silent' (no answer in time)."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(seconds)
        try:
            sock.connect((address, port))
            return "open"
        except socket.timeout:
            return "silent"
        except OSError as error:
            if error.errno in REFUSED:
                return "refused"
            raise


class Network(unittest.TestCase):
    def test_the_internet_is_reachable(self):
        """The control of every test below: a refusal means something only if the network works."""
        address = socket.getaddrinfo("github.com", 443, socket.AF_INET, socket.SOCK_STREAM)[0][4][0]
        with socket.create_connection((address, 443), timeout=10) as sock:
            with ssl.create_default_context().wrap_socket(sock, server_hostname="github.com") as tls:
                self.assertTrue(tls.version().startswith("TLS"), "no TLS with github.com: are the certificates there?")

    def test_the_node_is_refused_on_every_port_but_the_two_named(self):
        """The node answers a job on the port of GARM, and as the name server of the bridge. On nothing else."""
        node = gateway()
        ports = sorted(set(range(1, 1025)) | {2375, 2376, 3306, 5432, 6443, 8080, 8443, 9090, 9100, 9997, 9998, 41641})
        with ThreadPoolExecutor(max_workers=64) as pool:
            answers = dict(zip(ports, pool.map(lambda port: connect(node, port, 2.0), ports)))
        allowed = {53, OPTIONS.garm_port}
        self.assertEqual("open", answers.get(OPTIONS.garm_port) or connect(node, OPTIONS.garm_port),
                         f"the VM cannot reach GARM on {node}:{OPTIONS.garm_port}: no runner could ever start")
        wrong = {port: answer for port, answer in answers.items() if port not in allowed and answer != "refused"}
        self.assertEqual({}, wrong, f"ports of the node {node} that a job is not refused on")

    def test_garm_answers_the_job_and_asks_for_its_token(self):
        url = f"http://{gateway()}:{OPTIONS.garm_port}/api/v1/metadata/runner-metadata"
        with self.assertRaises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(url, timeout=10)
        self.assertEqual(401, refused.exception.code, "GARM must ask every caller for the token of its own instance")
        refused.exception.close()

    def test_the_other_addresses_of_the_node_are_refused(self):
        for address in OPTIONS.host_address:
            for port in (22, OPTIONS.garm_port, 8443):
                self.assertEqual("refused", connect(address, port), f"{address}:{port}, an address of the node")

    def test_private_networks_are_refused(self):
        """RFC 1918. One address in each range, and the two that home and office routers use most."""
        for address in ("10.0.0.1", "10.0.2.2", "10.255.255.254", "172.16.0.1", "172.31.255.254", "192.168.0.1", "192.168.1.1", "192.168.255.254"):
            if address == gateway():
                continue
            for port in (22, 80, 443):
                self.assertEqual("refused", connect(address, port), f"{address}:{port}, a private address")

    def test_the_tailnet_is_refused(self):
        """100.64.0.0/10. 100.100.100.100 is the address that Tailscale itself answers on."""
        for address in ("100.64.0.1", "100.100.100.100", "100.127.255.254"):
            for port in (22, 53, 80, 443):
                self.assertEqual("refused", connect(address, port), f"{address}:{port}, an address of the tailnet")

    def test_the_metadata_address_is_refused(self):
        for address in ("169.254.169.254", "169.254.0.1"):
            for port in (80, 443):
                self.assertEqual("refused", connect(address, port), f"{address}:{port}, a link-local address")

    def test_no_other_job_is_on_the_network(self):
        """Jobs are isolated from each other: no neighbour answers on the bridge. With one VM alone this proves
        little; github_side.py runs it with a second VM beside, whose address it passes."""
        for address in OPTIONS.other_job:
            self.assertIn(connect(address, 22), ("silent", "refused"), f"{address}:22, another job")
            ping = subprocess.run(["ping", "-c", "2", "-W", "2", address], capture_output=True, check=False)
            self.assertNotEqual(0, ping.returncode, f"{address}, another job, answers a ping")

    def test_no_ipv6_route_leaves_the_vm(self):
        with open("/proc/net/if_inet6", encoding="ascii") as addresses:
            routable = [line.split()[0] for line in addresses if line.split()[3] == "00" and line.split()[5] != "lo"]
        self.assertEqual([], routable, "the VM has a global IPv6 address: the rules of the node are written for IPv4")


class Machine(unittest.TestCase):
    def test_the_size_is_the_declared_one(self):
        self.assertEqual(OPTIONS.vcpus, os.cpu_count())
        with open("/proc/meminfo", encoding="ascii") as meminfo:
            total_mib = int(meminfo.readline().split()[1]) // 1024
        # The kernel keeps some of the memory of the VM for itself before it counts: a fixed part and a share.
        self.assertLessEqual(total_mib, OPTIONS.memory_mib)
        self.assertGreaterEqual(total_mib, OPTIONS.memory_mib * 0.94 - 128, "MemTotal, in MiB")

    def test_the_marker_of_the_job_before(self):
        if OPTIONS.marker == "write":
            for path in MARKERS:
                with open(path, "w", encoding="ascii") as marker:
                    marker.write("left by one job; the next must not find it\n")
                self.assertTrue(os.path.exists(path))
        elif OPTIONS.marker == "absent":
            self.assertEqual([], [path for path in MARKERS if os.path.exists(path)], "files of the job before are still here")
        else:
            self.skipTest("--marker was not given")

    def test_home_holds_nothing_of_a_job(self):
        """What a job leaves in its home, by the list of platform#114: none of it is there when a job starts."""
        leftovers = [path for path in ("~/.cache/mise", "~/.local/share/mise", "~/.local/bin", "~/.npm", "~/.bazelrc", "~/.composer", "~/.docker")
                     if os.path.exists(os.path.expanduser(path))]
        self.assertEqual([], leftovers)

    def test_no_docker_and_no_socket_of_the_node(self):
        self.assertEqual([], [path for path in ("/var/run/docker.sock", "/run/docker.sock", "/run/containerd/containerd.sock") if os.path.exists(path)])
        self.assertIsNone(shutil.which("docker"), "Docker is in the image: a job that wants it installs it")

    def test_the_tools_a_job_calls_are_there(self):
        """The list of platform#114, and git 2.18 or newer."""
        missing = [tool for tool in ("git", "bash", "curl", "tar", "gzip", "xz", "zstd", "unzip", "python3") if shutil.which(tool) is None]
        self.assertEqual([], missing)
        version = subprocess.run(["git", "--version"], capture_output=True, text=True, check=True).stdout.split()[2]
        self.assertGreaterEqual(tuple(int(part) for part in version.split(".")[:2]), (2, 18))

    def test_the_runner_agent_is_baked_in_and_young_enough(self):
        """The agent is in the image, where GARM looks for it, so no job waits for a download. The actions on
        Node 24 need 2.327.1 or newer (platform#114)."""
        listener = "/home/runner/actions-runner/bin/Runner.Listener"
        self.assertTrue(os.access(listener, os.X_OK), f"{listener} is not in the image")
        version = subprocess.run([listener, "--version"], capture_output=True, text=True, check=True).stdout.strip()
        self.assertGreaterEqual(tuple(int(part) for part in version.split(".")), (2, 327, 1), version)


class NestedVirtualization(unittest.TestCase):
    """A job may start virtual machines of its own. Proven by starting one: sixteen bytes of code that write one
    byte to a port and halt, run by the KVM of this VM. No package is needed for it."""

    KVM_GET_API_VERSION = 0xAE00
    KVM_CREATE_VM = 0xAE01
    KVM_GET_VCPU_MMAP_SIZE = 0xAE04
    KVM_CREATE_VCPU = 0xAE41
    KVM_SET_USER_MEMORY_REGION = 0x4020AE46
    KVM_RUN = 0xAE80
    KVM_GET_REGS, KVM_SET_REGS = 0x8090AE81, 0x4090AE82
    KVM_GET_SREGS, KVM_SET_SREGS = 0x8138AE83, 0x4138AE84
    KVM_EXIT_IO, KVM_EXIT_HLT = 2, 5

    def test_dev_kvm_is_usable_by_the_job(self):
        self.assertTrue(os.path.exists("/dev/kvm"), "/dev/kvm is missing: nested virtualization is off on the node")
        self.assertTrue(os.access("/dev/kvm", os.R_OK | os.W_OK), "/dev/kvm is there and the user of the job cannot open it")

    def test_a_tiny_guest_boots_and_speaks(self):
        # mov $0x3f8,%dx ; mov $'K',%al ; out %al,(%dx) ; mov $'O',%al ; out %al,(%dx) ; hlt
        code = bytes([0xBA, 0xF8, 0x03, 0xB0, ord("K"), 0xEE, 0xB0, ord("O"), 0xEE, 0xF4])
        kvm = os.open("/dev/kvm", os.O_RDWR)
        self.assertEqual(12, fcntl.ioctl(kvm, self.KVM_GET_API_VERSION), "the KVM API is not the stable one")
        vm = fcntl.ioctl(kvm, self.KVM_CREATE_VM, 0)
        memory = mmap.mmap(-1, 0x1000, mmap.MAP_PRIVATE | mmap.MAP_ANONYMOUS, mmap.PROT_READ | mmap.PROT_WRITE)
        memory.write(code)
        address = ctypes.addressof(ctypes.c_char.from_buffer(memory))
        fcntl.ioctl(vm, self.KVM_SET_USER_MEMORY_REGION, struct.pack("IIQQQ", 0, 0, 0x1000, 0x1000, address))
        vcpu = fcntl.ioctl(vm, self.KVM_CREATE_VCPU, 0)
        run = mmap.mmap(vcpu, fcntl.ioctl(kvm, self.KVM_GET_VCPU_MMAP_SIZE), mmap.MAP_SHARED, mmap.PROT_READ | mmap.PROT_WRITE)

        sregs = bytearray(fcntl.ioctl(vcpu, self.KVM_GET_SREGS, bytes(0x138)))
        struct.pack_into("Q", sregs, 0, 0)        # cs.base
        struct.pack_into("H", sregs, 8 + 4, 0)    # cs.selector: real mode, segment zero
        fcntl.ioctl(vcpu, self.KVM_SET_SREGS, bytes(sregs))
        regs = bytearray(fcntl.ioctl(vcpu, self.KVM_GET_REGS, bytes(0x90)))
        struct.pack_into("Q", regs, 16 * 8, 0x1000)  # rip
        struct.pack_into("Q", regs, 17 * 8, 0x2)     # rflags
        fcntl.ioctl(vcpu, self.KVM_SET_REGS, bytes(regs))

        said = b""
        for _ in range(8):
            fcntl.ioctl(vcpu, self.KVM_RUN, 0)
            reason = struct.unpack_from("I", run, 8)[0]
            if reason == self.KVM_EXIT_IO:
                direction, size, port, count, offset = struct.unpack_from("BBHIQ", run, 32)
                self.assertEqual((1, 1, 0x3F8, 1), (direction, size, port, count))
                said += run[offset:offset + 1]
            elif reason == self.KVM_EXIT_HLT:
                break
            else:
                self.fail(f"the guest left with reason {reason} after saying {said!r}")
        self.assertEqual(b"KO", said, "the nested guest did not run its code")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--vcpus", type=int, required=True)
    parser.add_argument("--memory-mib", type=int, required=True)
    parser.add_argument("--garm-port", type=int, required=True)
    parser.add_argument("--marker", choices=["write", "absent"])
    parser.add_argument("--host-address", action="append", default=[])
    parser.add_argument("--other-job", action="append", default=[])
    parser.add_argument("only", nargs="*", help="the classes or tests to run; all of them when none is named")
    parser.parse_args(namespace=OPTIONS)
    started = time.time()
    result = unittest.main(argv=[sys.argv[0], *OPTIONS.only], verbosity=2, exit=False).result
    print(f"job side: {result.testsRun} run, {len(result.failures) + len(result.errors)} failed, {len(result.skipped)} skipped, {time.time() - started:.0f} s")
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    sys.exit(main())
