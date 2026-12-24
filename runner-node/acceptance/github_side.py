#!/usr/bin/env python3
"""From "GitHub has a job" to "the VM is gone": the acceptance test of the whole chain, with a fake GitHub.

    sudo python3 github_side.py

It runs ON the node, as root. It registers a fake GitHub (github_fake.py, on the loopback) in the real GARM of the
node, as an organization is registered by hand: endpoint, credentials of a GitHub App, organization, scale set.
Then, twice: the fake assigns a job; GARM asks the provider for a VM; the VM appears; job_side.py runs inside it;
the fake says the job is over; the VM and its disk disappear. The first VM leaves a marker that the second must
not find. A third VM runs beside the second, to prove that two jobs do not see each other.

At the end it takes away everything it registered. It needs no GitHub and touches none.

What it does not prove is written at the top of github_fake.py: the runner agent in the VM never gets a job.
"""

import json
import os
import subprocess
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from declared import declared  # noqa: E402
from github_fake import GitHubFake  # noqa: E402

D = declared()
ENDPOINT = "acceptance-fake"
ORGANIZATION = "example-org"
SCALE_SET = "acceptance-linux-x64"
GROUP = "private-repositories"
PROJECT = D["project"]


def run(*command: str, check: bool = True, timeout: int = 300) -> str:
    done = subprocess.run(command, capture_output=True, text=True, check=False, timeout=timeout)
    if check and done.returncode != 0:
        raise AssertionError(f"{' '.join(command)}\n{done.stdout}\n{done.stderr}")
    return done.stdout.strip()


def garm(*arguments: str, check: bool = True):
    output = run("garm-cli", "--format", "json", *arguments, check=check)
    try:
        return json.loads(output) if output else None
    except ValueError:
        return output


def vms() -> list[dict]:
    return json.loads(run("incus", "list", "--project", PROJECT, "--format", "json"))


def volumes() -> list[str]:
    """Every dataset of ZFS that belongs to a VM of the project: its disk and its small configuration volume."""
    pool = json.loads(run("incus", "query", f"/1.0/storage-pools/{D['pool']}"))["config"]["zfs.pool_name"]
    return [name for name in run("zfs", "list", "-H", "-o", "name", "-r", f"{pool}/virtual-machines", check=False).splitlines()
            if name != f"{pool}/virtual-machines"]


def wait(what: str, condition, seconds: int):
    deadline = time.time() + seconds
    while time.time() < deadline:
        value = condition()
        if value:
            return value
        time.sleep(3)
    raise AssertionError(f"after {seconds} seconds: {what}\nGARM: {run('journalctl', '-u', 'garm', '-n', '25', '--no-pager', check=False)}")


def in_vm(name: str, *command: str, check: bool = True, timeout: int = 600) -> subprocess.CompletedProcess:
    done = subprocess.run(["incus", "exec", "--project", PROJECT, name, "--", *command], capture_output=True, text=True, check=False, timeout=timeout)
    if check and done.returncode != 0:
        raise AssertionError(f"in {name}: {' '.join(command)}\n{done.stdout}\n{done.stderr}")
    return done


class FromJobToNoVm(unittest.TestCase):
    """One test, in the order things happen. A failure stops it: every later step needs the one before."""

    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        key = os.path.join(cls.folder.name, "app.pem")
        # The private key of a GitHub App that does not exist, in the form GitHub gives one (PKCS#1). Made here,
        # used here, deleted at the end.
        run("openssl", "genrsa", "-traditional", "-out", key, "2048")
        public = run("openssl", "rsa", "-in", key, "-pubout")
        image = json.loads(run("incus", "query", f"/1.0/images/aliases/{D['image']}?project={PROJECT}"))
        agent = json.loads(run("incus", "query", f"/1.0/images/{image['target']}?project={PROJECT}"))["properties"]["runner-agent"]
        cls.fake = GitHubFake(app_id=1001, installation_id=2002, organization=ORGANIZATION, app_public_key_pem=public,
                              runner_group=GROUP, runner_version=agent)
        address = cls.fake.start()
        cls.addClassCleanup(cls.fake.stop)
        cls.addClassCleanup(lambda: print(f"\nthe fake answered {len(cls.fake.calls)} calls; outside its contract: {sorted(set(cls.fake.unknown))}; "
                                          f"refused: {sorted(set(cls.fake.refused))}", flush=True))
        cls.addClassCleanup(cls.folder.cleanup)
        cls.addClassCleanup(cls.unregister)
        cls.unregister()  # what a run that was killed may have left

        # The same commands as the README gives to register an organization, with the fake in place of github.com.
        garm("github", "endpoint", "create", "--name", ENDPOINT, "--description", "The fake GitHub of the acceptance test",
             "--base-url", address, "--api-base-url", f"{address}/api/v3", "--upload-url", f"{address}/api/uploads")
        garm("github", "credentials", "add", "--name", ENDPOINT, "--description", "The App of the fake GitHub", "--endpoint", ENDPOINT,
             "--auth-type", "app", "--app-id", "1001", "--app-installation-id", "2002", "--private-key-path", key)
        garm("organization", "add", "--name", ORGANIZATION, "--credentials", ENDPOINT, "--random-webhook-secret")
        cls.scale_set = garm("scaleset", "add", "--org", ORGANIZATION, "--endpoint", ENDPOINT, "--provider-name", "incus", "--name", SCALE_SET,
                             "--image", D["image"], "--flavor", D["profile"], "--runner-group", GROUP, "--runner-prefix", "job",
                             "--min-idle-runners", "0", "--max-runners", str(D["slots"]), "--extra-specs", '{"disable_updates": true}', "--enabled")

    @classmethod
    def unregister(cls):
        for scale_set in garm("scaleset", "list", check=False) or []:
            if scale_set.get("name") == SCALE_SET:
                garm("scaleset", "update", str(scale_set["id"]), "--enabled=false", "--max-runners", "0", check=False)
                for runner in garm("scaleset", "runner", "list", str(scale_set["id"]), check=False) or []:
                    garm("runner", "delete", "--force-remove-runner", runner["name"], check=False)
                deadline = time.time() + 180
                while time.time() < deadline and garm("scaleset", "runner", "list", str(scale_set["id"]), check=False):
                    time.sleep(3)
                garm("scaleset", "delete", str(scale_set["id"]), check=False)
        garm("organization", "delete", ORGANIZATION, "--endpoint", ENDPOINT, check=False)
        for credential in garm("github", "credentials", "list", check=False) or []:
            if credential.get("name") == ENDPOINT:
                garm("github", "credentials", "delete", str(credential["id"]), check=False)
        garm("github", "endpoint", "delete", ENDPOINT, check=False)

    def job_vm(self, already: set[str]) -> str:
        """The fake assigns a job, and GARM makes a VM for it. Returns the name once the VM has called GARM back."""
        request = self.fake.assign_job()
        name = wait("GARM asked the fake for a just-in-time runner", lambda: next((each for each in self.fake.runner_names() if each not in already), None), 120)
        self.requests[name] = request
        wait(f"the provider made the VM {name}", lambda: any(each["name"] == name and each["status"] == "Running" for each in vms()), 300)
        # The VM reaches GARM on the one port that is open to it, and says that the agent is installed. This is the
        # real path of a real runner: without the exception in the rules of the network, GARM never hears it.
        wait(f"{name} told GARM that its runner agent is installed",
             lambda: (garm("runner", "show", name, check=False) or {}).get("runner_status") in ("idle", "active"), 600)
        return name

    def run_job_side(self, name: str, *arguments: str) -> None:
        run("incus", "file", "push", "--project", PROJECT, os.path.join(HERE, "job_side.py"), f"{name}/tmp/job_side.py", "--mode", "0755")
        done = in_vm(name, "sudo", "--login", "--user", "runner", "python3", "/tmp/job_side.py", "--vcpus", str(D["vm_vcpus"]),
                     "--memory-mib", str(D["vm_memory_mib"]), "--garm-port", str(D["garm_port"]), *arguments, check=False)
        print(f"\n--- job side, in {name} ---\n{done.stderr}{done.stdout}", flush=True)
        self.assertEqual(0, done.returncode, f"the tests of the job side failed in {name}")

    def finish(self, name: str) -> None:
        self.fake.complete_job(self.requests[name], name)
        wait(f"the VM {name} is gone", lambda: all(each["name"] != name for each in vms()), 300)
        wait(f"the disk of {name} is gone", lambda: not [each for each in volumes() if name in each], 60)
        wait(f"GARM forgot {name}", lambda: garm("runner", "show", name, check=False) in (None, "") or "not found" in str(garm("runner", "show", name, check=False)).lower(), 120)

    def test_a_job_gets_a_fresh_vm_and_leaves_nothing(self):
        self.requests: dict[str, int] = {}
        self.assertEqual([], vms(), f"the project {PROJECT} must be empty before the test")
        # Every address of the node but the one of the bridge, which the VM finds by itself: its default route.
        addresses = [line.split()[3].split("/")[0] for line in run("ip", "-4", "-o", "addr", "show", "scope", "global").splitlines()
                     if line.split()[1] != D["bridge"]]
        hosts = [argument for address in addresses for argument in ("--host-address", address)]

        first = self.job_vm(set())
        self.assertEqual("virtual-machine", next(each["type"] for each in vms() if each["name"] == first))
        self.run_job_side(first, "--marker", "write", *hosts)
        self.finish(first)
        self.assertEqual([], vms())

        second = self.job_vm({first})
        self.assertNotEqual(first, second)
        third = self.job_vm({first, second})
        address_of_third = wait(f"{third} has an address", lambda: next(
            (address["address"] for each in vms() if each["name"] == third
             for name, interface in ((each.get("state") or {}).get("network") or {}).items() if name != "lo"
             for address in interface["addresses"] if address["family"] == "inet" and address["scope"] == "global"), None), 120)
        self.run_job_side(second, "--marker", "absent", "--other-job", address_of_third, *hosts)
        self.finish(second)
        self.finish(third)
        self.assertEqual([], vms(), "a VM is left after the jobs")
        self.assertEqual([], volumes(), "a disk is left after the jobs")

    def test_garm_made_no_call_outside_the_contract(self):
        """Runs last (the order is by name): what GARM asked of the fake in the test above."""
        self.assertEqual([], sorted(set(self.fake.unknown)), "GARM made calls that the contract of the fake does not describe")
        self.assertEqual([], sorted(set(self.fake.refused)), "the fake refused calls of GARM")
        made = set(self.fake.calls)
        for expected in ("POST /api/v3/app/installations/2002/access_tokens", "POST /api/v3/orgs/example-org/actions/runners/registration-token",
                         "POST /api/v3/actions/runner-registration", "POST /_services/actions/_apis/runtime/runnerscalesets"):
            self.assertIn(expected, made)
        self.assertTrue(any("/generatejitconfig" in each for each in made))


if __name__ == "__main__":
    if os.geteuid() != 0:
        sys.exit("github side: run as root (sudo python3 github_side.py)")
    unittest.main(verbosity=2)
