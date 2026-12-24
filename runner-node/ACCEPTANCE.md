# Acceptance tests of a runner node

What a node must be, as tests that run. They were written before the role, and seen failing on a clean machine.
Each line below is one test or one group; the file that holds it is named, and the test says the rest.

Run them on the node, from the checkout that the bootstrap made:

    cd /var/lib/runner-node/checkout/runner-node/acceptance
    python3 unit.py                # anywhere: needs no node
    sudo python3 host_side.py      # what the node is
    sudo python3 github_side.py    # the whole chain with a fake GitHub; it runs job_side.py inside the VMs

`github_side.py` needs an empty project: run it when no job is running. It registers a fake organization in the
GARM of the node and takes it away at the end. It talks to no GitHub.

## A. The apply (`bootstrap.sh`, read by `throwaway/prove.sh`)

| | Property | How it is tested |
|---|---|---|
| A1 | A dry run on a clean machine ends without an error, shows what would change, and changes nothing | `prove.sh`: the recap says `failed=0` and `changed` above zero; Incus and GARM are still absent |
| A2 | The apply ends without an error | `prove.sh`: the recap says `failed=0` |
| A3 | A second apply changes nothing | `prove.sh`: the recap says `changed=0` |
| A4 | A dry run after the apply shows no change | `prove.sh`: the recap says `changed=0` |
| A5 | A machine that is not ready is refused before anything changes, with everything that is missing in one message | Seen by hand in the throwaway VM, with no secrets and too little memory |

## B. The host side (`host_side.py`)

| | Property | Test |
|---|---|---|
| B1 | GARM, its CLI and the provider are, byte for byte, the programs in the pinned archives | `Versions` |
| B2 | GARM runs as its own user, not root, and starts with the machine | `Services.test_garm_runs_as_its_own_user` |
| B3 | Incus, the rules of the network and the weekly build of the image are up | `Services.test_incus_and_the_rules_of_the_network_are_up` |
| B4 | GARM listens on the address of the bridge and on no other, and asks every caller for a login | `Services.test_garm_answers_on_the_bridge_and_nowhere_else` |
| B5 | The secrets are files of root alone | `Services.test_the_secrets_are_files_of_root_alone` |
| B6 | The storage is ZFS on a file of the root filesystem, of the share of the space that was free at the first apply | `Storage`, and `unit.py` for the rule itself, from a fixture |
| B7 | The storage is the one of the first apply: it was not made again | `Storage.test_the_pool_is_the_one_of_the_first_install` |
| B8 | The limits of the project are the totals of the pool: slots, slots × memory, slots × processors | `Capacity.test_the_limits_of_the_project_are_the_totals_of_the_pool` |
| B9 | One VM more than the slots is refused | `Capacity.test_one_vm_more_than_the_slots_is_refused` |
| B10 | The bridge has the declared range, no IPv6, and every VM is alone on it | `Network` |
| B11 | The rules that the kernel holds are the rules of the file | `Network.test_the_rules_are_loaded_as_they_are_written` |
| B12 | The image of a job is there, is a VM image, and is younger than the declared age | `Image.test_the_image_of_the_jobs_is_there_and_young` |
| B13 | Nested virtualization is on | `Image.test_nested_virtualization_is_on` |

## C. The job side (`job_side.py`, inside a job VM)

| | Property | Test |
|---|---|---|
| C1 | The internet is reachable, with certificates | `Network.test_the_internet_is_reachable` |
| C2 | The node refuses the job on every port but GARM's and the name service of the bridge | `Network.test_the_node_is_refused_on_every_port_but_the_two_named` |
| C3 | GARM answers the job, and asks for the token of its own instance | `Network.test_garm_answers_the_job_and_asks_for_its_token` |
| C4 | Every other address of the node is refused | `Network.test_the_other_addresses_of_the_node_are_refused` |
| C5 | Private networks (RFC 1918) are refused | `Network.test_private_networks_are_refused` |
| C6 | The tailnet (100.64.0.0/10) is refused | `Network.test_the_tailnet_is_refused` |
| C7 | Link-local, with the metadata address 169.254.169.254, is refused | `Network.test_the_metadata_address_is_refused` |
| C8 | Another job on the same node is not reachable | `Network.test_no_other_job_is_on_the_network` |
| C9 | The VM has no routable IPv6 address | `Network.test_no_ipv6_route_leaves_the_vm` |
| C10 | Processors and memory are the declared size | `Machine.test_the_size_is_the_declared_one` |
| C11 | HOME and /tmp are fresh: the marker that one VM leaves is not in the next | `Machine.test_the_marker_of_the_job_before`, `Machine.test_home_holds_nothing_of_a_job` |
| C12 | No Docker, and no socket of the node | `Machine.test_no_docker_and_no_socket_of_the_node` |
| C13 | The tools a job calls are there; the runner agent is baked in and new enough | `Machine.test_the_tools_a_job_calls_are_there`, `Machine.test_the_runner_agent_is_baked_in_and_young_enough` |
| C14 | `/dev/kvm` is usable by the job, and a tiny nested guest boots | `NestedVirtualization` |

"Refused" means an answer that says no, at once. A silent address fails the test: it could be an address that
does not exist, which proves nothing about the rule.

## D. The GitHub side (`github_side.py`, with `github_fake.py`)

| | Property | Test |
|---|---|---|
| D1 | An organization is registered with the commands of the README: endpoint, App credentials, organization, scale set | `FromJobToNoVm.setUpClass` |
| D2 | GitHub assigns a job: GARM asks for a just-in-time runner and the provider makes a VM, a virtual machine, in the project | `test_a_job_gets_a_fresh_vm_and_leaves_nothing` |
| D3 | The VM reaches GARM through the one open port and reports its runner agent installed | the same test |
| D4 | The tests of the job side pass inside that VM | the same test |
| D5 | The job is over: the VM is gone, its disk is gone, and GARM has forgotten the runner | the same test |
| D6 | The next VM is another one and holds nothing of the first | the same test |
| D7 | Two VMs at once do not reach each other | the same test |
| D8 | GARM made no call that the contract of the fake does not describe, and none was refused | `test_garm_made_no_call_outside_the_contract` |

Where D stops is written at the top of `github_fake.py`: the runner agent in the VM gets an invented
configuration and never takes a job. And the fake forgets a runner when its job is over, because we believe
GitHub does: GARM v0.2.2 does not ask for it. That a real job runs, on the real GitHub, is the canary:
`.github/workflows/runner-canary.yml`, which runs group C in two real jobs.
