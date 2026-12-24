#!/usr/bin/env python3
"""What the node must be after the apply: the acceptance tests that run ON the node, as root.

    sudo python3 host_side.py

They read what was declared (the defaults of the role, the pins, and the overrides of the admin if there are any)
and compare it with what the node is. They change nothing but one thing, which they take away again: three empty
VMs, never started, to prove that the fourth is refused.
"""

import hashlib
import io
import json
import os
import pwd
import subprocess
import sys
import tarfile
import time
import unittest
import urllib.error
import urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "roles", "runner_node", "filter_plugins"))
from declared import declared  # noqa: E402  (beside this file)
from storage import pool_bytes  # noqa: E402  (the rule that the role itself uses)

D = declared()


def run(*command: str, check: bool = True) -> str:
    return subprocess.run(command, capture_output=True, text=True, check=check).stdout.strip()


def incus_json(*path_and_flags: str):
    return json.loads(run("incus", "query", *path_and_flags))


class Versions(unittest.TestCase):
    """Each program is, byte for byte, the one inside the archive that the pins name."""

    def _same_as_pinned(self, archive: str, sha256: str, member: str, installed: str):
        with open(archive, "rb") as file:
            data = file.read()
        self.assertEqual(sha256, hashlib.sha256(data).hexdigest(), f"{archive} is not the pinned archive")
        with tarfile.open(fileobj=io.BytesIO(data)) as tar:
            pinned = tar.extractfile(member).read()
        with open(installed, "rb") as file:
            self.assertEqual(hashlib.sha256(pinned).hexdigest(), hashlib.sha256(file.read()).hexdigest(), f"{installed} is not the {member} of {archive}")

    def test_garm_is_the_pinned_one(self):
        self._same_as_pinned(f"/var/cache/runner-node/garm-{D['garm_version']}.tgz", D["garm_sha256"], "garm", "/usr/local/bin/garm")

    def test_garm_cli_is_the_pinned_one(self):
        self._same_as_pinned(f"/var/cache/runner-node/garm-cli-{D['garm_version']}.tgz", D["garm_cli_sha256"], "garm-cli", "/usr/local/bin/garm-cli")

    def test_the_provider_is_the_pinned_one(self):
        self._same_as_pinned(f"/var/cache/runner-node/garm-provider-incus-{D['provider_version']}.tgz", D["provider_sha256"], "garm-provider-incus", "/opt/garm/providers.d/garm-provider-incus")

    def test_the_running_garm_says_the_pinned_version(self):
        self.assertIn(D["garm_version"], run("garm-cli", "controller", "show"))


class Services(unittest.TestCase):
    def test_garm_runs_as_its_own_user(self):
        self.assertEqual("active", run("systemctl", "is-active", "garm.service", check=False))
        self.assertEqual("enabled", run("systemctl", "is-enabled", "garm.service", check=False))
        pid = run("systemctl", "show", "--property=MainPID", "--value", "garm.service")
        self.assertEqual("garm", pwd.getpwuid(os.stat(f"/proc/{pid}").st_uid).pw_name)
        self.assertNotEqual(0, os.stat(f"/proc/{pid}").st_uid)

    def test_incus_and_the_rules_of_the_network_are_up(self):
        self.assertEqual("active", run("systemctl", "is-active", "incus.service", check=False))
        # Ubuntu starts Incus by its socket, and GARM asks for it at every start of the machine.
        for unit in ("incus.socket", "runner-node-firewall.service", "runner-node-image.timer"):
            self.assertEqual("active", run("systemctl", "is-active", unit, check=False), unit)
            self.assertEqual("enabled", run("systemctl", "is-enabled", unit, check=False), unit)
        # No VM without the rules: Incus requires the unit that loads them.
        self.assertIn("runner-node-firewall.service", run("systemctl", "show", "--property=Requires", "--value", "incus.service"))

    def test_garm_answers_on_the_bridge_and_nowhere_else(self):
        listening = [line.split()[3] for line in run("ss", "-Hltnp").splitlines() if '"garm"' in line]
        self.assertEqual([f"{D['bridge_address']}:{D['garm_port']}"], listening)
        with self.assertRaises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(f"http://{D['bridge_address']}:{D['garm_port']}/api/v1/controller-info", timeout=10)
        self.assertEqual(401, refused.exception.code, "GARM must ask for a login")
        refused.exception.close()
        controller = run("garm-cli", "controller", "show")
        self.assertIn(f"http://{D['bridge_address']}:{D['garm_port']}/api/v1/metadata", controller)
        self.assertIn(f"http://{D['bridge_address']}:{D['garm_port']}/api/v1/callbacks", controller)

    def test_the_secrets_are_files_of_root_alone(self):
        self.assertEqual(0o700, os.stat(D["secrets_dir"]).st_mode & 0o777)
        for name in ("database-passphrase", "jwt-secret", "admin-password"):
            status = os.stat(os.path.join(D["secrets_dir"], name))
            self.assertEqual((0, 0o600), (status.st_uid, status.st_mode & 0o777), name)
        config = os.stat("/etc/garm/config.toml")
        self.assertEqual(0o640, config.st_mode & 0o777)
        self.assertEqual(("root", "garm"), (pwd.getpwuid(config.st_uid).pw_name, run("stat", "-c", "%G", "/etc/garm/config.toml")))


class Storage(unittest.TestCase):
    def setUp(self):
        with open("/var/lib/runner-node/storage.json", encoding="ascii") as file:
            self.record = json.load(file)

    def test_the_pool_is_zfs_on_a_file_of_the_root_filesystem(self):
        pool = incus_json(f"/1.0/storage-pools/{D['pool']}")
        self.assertEqual("zfs", pool["driver"])
        source = pool["config"]["source"]
        self.assertTrue(os.path.isfile(source), f"{source} is not a file")
        self.assertEqual(os.stat("/").st_dev, os.stat(source).st_dev, "the file is not on the root filesystem")

    def test_the_file_has_the_size_of_the_rule(self):
        """The share of the space that was free at the first install, in whole MiB."""
        expected = pool_bytes(self.record["free_bytes_at_first_install"], D["storage_share_percent"])
        self.assertEqual(expected, self.record["pool_bytes"])
        source = incus_json(f"/1.0/storage-pools/{D['pool']}")["config"]["source"]
        self.assertEqual(expected, os.stat(source).st_size)

    def test_the_pool_is_the_one_of_the_first_install(self):
        """A second apply must not make it again: the pool keeps the identity it was given once."""
        zpool = incus_json(f"/1.0/storage-pools/{D['pool']}")["config"]["zfs.pool_name"]
        with open("/var/lib/runner-node/pool-guid", encoding="ascii") as file:
            self.assertEqual(file.read().strip(), run("zpool", "get", "-Hp", "-o", "value", "guid", zpool))

    def test_the_cache_of_zfs_is_capped(self):
        with open("/sys/module/zfs/parameters/zfs_arc_max", encoding="ascii") as file:
            self.assertEqual(D["zfs_arc_max_mib"] * 1024 * 1024, int(file.read()))


class Capacity(unittest.TestCase):
    def setUp(self):
        self.project = incus_json(f"/1.0/projects/{D['project']}")["config"]
        self.profile = incus_json(f"/1.0/profiles/{D['profile']}?project={D['project']}")

    def test_the_limits_of_the_project_are_the_totals_of_the_pool(self):
        self.assertEqual(str(D["slots"]), self.project["limits.virtual-machines"])
        self.assertEqual("0", self.project["limits.containers"])
        self.assertEqual(f"{D['slots'] * D['vm_memory_mib']}MiB", self.project["limits.memory"])
        self.assertEqual(str(D["slots"] * D["vm_vcpus"]), self.project["limits.cpu"])

    def test_the_flavour_is_the_declared_size(self):
        self.assertEqual(str(D["vm_vcpus"]), self.profile["config"]["limits.cpu"])
        self.assertEqual(f"{D['vm_memory_mib']}MiB", self.profile["config"]["limits.memory"])
        self.assertEqual({"type": "disk", "path": "/", "pool": D["pool"], "size": f"{D['vm_disk_gib']}GiB"}, self.profile["devices"]["root"])

    def test_one_vm_more_than_the_slots_is_refused(self):
        names = [f"acceptance-limit-{index}" for index in range(D["slots"] + 1)]
        created = []
        try:
            for name in names:
                made = subprocess.run(["incus", "init", "--project", D["project"], "--vm", "--empty", "--profile", D["profile"], name], capture_output=True, text=True, check=False)
                if made.returncode != 0:
                    self.assertEqual(D["slots"], len(created), f"refused too early: {made.stderr}")
                    self.assertIn("reached maximum number of instances", made.stderr.lower())
                    break
                created.append(name)
            else:
                self.fail(f"the project took {len(names)} VMs: its limit is {D['slots']}")
        finally:
            for name in created:
                run("incus", "delete", "--project", D["project"], "--force", name)


class Network(unittest.TestCase):
    def test_the_bridge_has_the_declared_address_and_no_ipv6(self):
        bridge = incus_json(f"/1.0/networks/{D['bridge']}")["config"]
        self.assertEqual(f"{D['bridge_address']}/{D['bridge_prefix']}", bridge["ipv4.address"])
        self.assertEqual("none", bridge["ipv6.address"])
        self.assertEqual("true", bridge["ipv4.nat"])

    def test_every_job_is_alone_on_the_bridge(self):
        nic = incus_json(f"/1.0/profiles/{D['profile']}?project={D['project']}")["devices"]["eth0"]
        self.assertEqual({"type": "nic", "network": D["bridge"], "name": "eth0", "security.port_isolation": "true"}, nic)

    def test_the_rules_are_loaded_as_they_are_written(self):
        """What the kernel holds is what the file says: the table is listed and compared with a check of the file."""
        table = json.loads(run("nft", "-j", "list", "table", "inet", "runner_node"))["nftables"]
        chains = {each["chain"]["name"]: each["chain"] for each in table if "chain" in each}
        self.assertEqual({"to_the_node", "through_the_node"}, set(chains))
        self.assertEqual(("input", "forward"), (chains["to_the_node"]["hook"], chains["through_the_node"]["hook"]))
        text = run("nft", "list", "table", "inet", "runner_node")
        for network in D["denied_networks"]:
            self.assertIn(network, text)
        self.assertIn(f'iifname != "{D["bridge"]}" return', text)
        self.assertIn(f"ip daddr {D['bridge_address']} tcp dport {D['garm_port']} accept", text)
        self.assertIn("ip daddr @denied meta l4proto tcp reject with tcp reset", text)
        self.assertEqual("", run("nft", "--check", "--file", "/etc/runner-node/firewall.nft"))

    def test_the_bridge_overlaps_no_other_network_of_the_node(self):
        routes = [line.split()[0] for line in run("ip", "-4", "route").splitlines() if f"dev {D['bridge']}" not in line and line.split()[0] != "default"]
        import ipaddress
        ours = ipaddress.ip_network(f"{D['bridge_address']}/{D['bridge_prefix']}", strict=False)
        self.assertEqual([], [route for route in routes if ipaddress.ip_network(route, strict=False).overlaps(ours)])


class Image(unittest.TestCase):
    def test_the_image_of_the_jobs_is_there_and_young(self):
        """GitHub gives no job to a runner agent older than 63 days. The image is made again every week; an image
        older than the declared age means that the timer stopped."""
        alias = incus_json(f"/1.0/images/aliases/{D['image']}?project={D['project']}")
        image = incus_json(f"/1.0/images/{alias['target']}?project={D['project']}")
        self.assertEqual("virtual-machine", image["type"])
        created = time.mktime(time.strptime(image["created_at"][:19], "%Y-%m-%dT%H:%M:%S"))
        self.assertLess((time.time() - created) / 86400, D["image_max_age_days"], "the image is too old: journalctl -u runner-node-image")
        self.assertRegex(image["properties"].get("runner-agent", ""), r"^\d+\.\d+\.\d+$")

    def test_the_provider_makes_virtual_machines_in_the_project(self):
        with open("/etc/garm/garm-provider-incus.toml", encoding="ascii") as file:
            config = file.read()
        self.assertIn('instance_type = "virtual-machine"', config)
        self.assertIn(f'project_name = "{D["project"]}"', config)
        self.assertIn("include_default_profile = false", config)

    def test_nested_virtualization_is_on(self):
        values = []
        for module in ("kvm_intel", "kvm_amd"):
            path = f"/sys/module/{module}/parameters/nested"
            if os.path.exists(path):
                with open(path, encoding="ascii") as file:
                    values.append(file.read().strip())
        self.assertTrue(values and values[0] in ("1", "Y"), f"nested is {values}")


if __name__ == "__main__":
    if os.geteuid() != 0:
        sys.exit("host side: run as root (sudo python3 host_side.py)")
    unittest.main(verbosity=2)
