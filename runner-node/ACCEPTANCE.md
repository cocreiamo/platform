# Acceptance tests of a runner node

What a node must be, as tests that run. They were written before the role, and seen failing on a clean machine.
Each line below is one test or one group; the file that holds it is named, and the test says the rest.

Run them on the node, from the checkout that the bootstrap made. `node` is the Node that the apply installed:

    cd /var/lib/runner-node/checkout/runner-node/acceptance
    node unit.test.ts            # anywhere: needs no node
    sudo node host_side.ts       # what the node is
    sudo node github_side.ts     # the whole chain with a fake GitHub; it runs job_side.ts inside the VMs

Each ends with its totals, and `fail 0` is what matters. `github_side.ts` needs an empty project: run it when no
job is running. It registers a fake organization in the GARM of the node and takes it away at the end. It talks to
no GitHub. `host_side.ts` asks GitHub one thing, without signing in: which runner agents exist.

## A. The apply (`bootstrap.sh`, read by `throwaway/prove.sh`)

| | Property | How it is tested |
|---|---|---|
| A1 | A dry run on a clean machine ends without an error, shows what would change, and changes nothing | `prove.sh`: the recap says `failed=0` and `changed` above zero; Incus, GARM and Node are still absent |
| A2 | The apply ends without an error | `prove.sh`: the recap says `failed=0` |
| A3 | A second apply changes nothing | `prove.sh`: the recap says `changed=0` |
| A4 | A dry run after the apply shows no change | `prove.sh`: the recap says `changed=0` |
| A5 | A machine that is not ready is refused before anything changes, with everything that is missing in one message | Seen by hand in the throwaway VM, with no secrets and too little memory |
| A6 | An apply whose pinned runner agent is too far behind the newest is refused, with one line | The rule: `unit.test.ts`. The refusal itself: seen by hand in the throwaway VM, with an older agent and fewer days allowed written in the overrides |
| A7 | An upgrade keeps the node: on a node prepared with an earlier release, the apply converges with no step by hand, and the storage, its recorded size, the database of GARM and a registration are the same ones after it | `FROM=<release tag> prove.sh`: every step of A to D on top of that release, and the comparison of before and after |

## B. The host side (`host_side.ts`)

| | Property | Test |
|---|---|---|
| B1 | GARM, its CLI, the provider, Node and the registry are, byte for byte, the programs in the pinned archives | `every program is the pinned one` |
| B2 | GARM runs as its own user, not root, and starts with the machine | `GARM runs as its own user` |
| B3 | Incus, the rules of the network and the weekly build of the image are up | `Incus, the rules of the network and the weekly build of the image are up` |
| B4 | GARM listens on the address of the bridge and on no other, and asks every caller for a login | `GARM answers on the bridge and nowhere else, and asks for a login` |
| B5 | The secrets are files of root alone | `the secrets are files of root alone` |
| B6 | The storage is ZFS on a file of the root filesystem, of the share of the space that was free at the first apply | `the storage`, and `unit.test.ts` for the rule itself, from a fixture |
| B7 | The storage is the one of the first apply: it was not made again | `the pool is the one of the first install` |
| B8 | The limits of the project are the totals of the pool: slots, slots × memory, slots × processors | `the limits of the project are the totals of the pool` |
| B9 | One VM more than the slots is refused | `one VM more than the slots is refused` |
| B10 | The bridge has the declared range, no IPv6, and every VM is alone on it | `the network` |
| B11 | The rules that the kernel holds are the rules of the file | `the rules are loaded as they are written` |
| B12 | The image of a job is there, is a VM image, and is younger than the declared age | `the image is there, is a VM image, and is young` |
| B13 | Nested virtualization is on | `nested virtualization is on` |
| B14 | The runner agent, the base of the image and the packages of Docker Engine are the pinned files, the image was made from them and from the declaration that the node holds now, and the folder of downloads holds nothing that no pin names | `the runner agent and the base of the image are the pinned files`, `the packages of Docker Engine are the pinned files`, `the image of a job was made from the pinned agent, the pinned base and the pinned Docker`, `nothing is in the cache that no pin names` |
| B15 | The pinned runner agent has not had a newer one for more days than are allowed | `the pinned runner agent is not too far behind the newest`, and `unit.test.ts` for the rule, from a fixture |
| B16 | No timer applies a release: a node changes when its admin applies one | `no timer applies a release: the one timer of the node builds the image` |
| B17 | The cache of images runs as its own user and answers on the address of the bridge and on no other | `the cache of images runs as its own user, on the bridge and nowhere else` |
| B18 | The cache mirrors ghcr.io, holds no credential, and deletes by itself what it fetched long ago | `the cache mirrors ghcr.io, holds no credential, and deletes what is old` |
| B19 | The cache lives in the storage of the jobs, not on the root filesystem, and has a limit of size | `the cache lives in the storage of the jobs, with a limit` |

## C. The job side (`job_side.ts`, inside a job VM)

| | Property | Test |
|---|---|---|
| C1 | The internet is reachable, with certificates | `the internet is reachable` |
| C2 | The node refuses the job on every port but GARM's, the one of the cache of images, and the name service of the bridge | `the node is refused on every port but the three named` |
| C3 | GARM answers the job, and asks for the token of its own instance | `GARM answers the job and asks for its token` |
| C4 | Every other address of the node is refused | `the other addresses of the node are refused` |
| C5 | Private networks (RFC 1918) are refused | `private networks are refused` |
| C6 | The tailnet (100.64.0.0/10) is refused | `the tailnet is refused` |
| C7 | Link-local, with the metadata address 169.254.169.254, is refused | `the metadata address is refused` |
| C8 | Another job on the same node is not reachable | `no other job is on the network` |
| C9 | The VM has no routable IPv6 address | `no IPv6 route leaves the VM` |
| C10 | Processors and memory are the declared size | `the size is the declared one` |
| C11 | HOME and /tmp are fresh: the marker that one VM leaves is not in the next | `the marker of the job before`, `HOME holds nothing of a job` |
| C12 | The image holds no tool of a project: the node does not decide what the environment of a job contains | `the image holds no tool of a project`, and `unit.test.ts`: `the image of a job gets no tool of a project` |
| C13 | The runner agent is baked in and is the pinned one | `the runner agent is baked in, and is the pinned one` |
| C14 | `/dev/kvm` is usable by the job, and a tiny nested guest boots | `nested virtualization`, with `nested_guest.py` |
| C15 | Docker Engine is there for the user of the job, and is the pinned one | `Docker is there for the user of the job, and is the pinned one` |
| C16 | Docker asks the cache of the node first for an image of ghcr.io, and the cache answers without asking who the job is | `Docker asks the cache of the node first for an image of ghcr.io` |
| C17 | A public image of ghcr.io, named by its digest, arrives and runs | `the image of a job arrives, named by its digest` |
| C18 | A container of the job is refused wherever the job is: C1 to C9 pass again, by the same file, inside a container | `a container is refused wherever the job is refused` |

"Refused" means an answer that says no, at once. A silent address fails the test: it could be an address that
does not exist, which proves nothing about the rule.

`job_side.ts` tries the ports of the machine that is its gateway. Run it in a job VM and nowhere else.

## D. The GitHub side (`github_side.ts`, with `github_fake.ts`)

| | Property | Test |
|---|---|---|
| D1 | An organization is registered with the commands of the README: endpoint, App credentials, organization, scale set | the `before` of `from a job to no VM` |
| D2 | GitHub assigns a job: GARM asks for a just-in-time runner and the provider makes a VM, a virtual machine, in the project | `a job gets a fresh VM and leaves nothing` |
| D3 | The VM reaches GARM through the one open port and reports its runner agent installed | the same test |
| D4 | The tests of the job side pass inside that VM | the same test |
| D5 | The job is over: the VM is gone, its disk is gone, and GARM has forgotten the runner | the same test |
| D6 | The next VM is another one and holds nothing of the first | the same test |
| D7 | Two VMs at once do not reach each other | the same test |
| D8 | GARM made no call that the contract of the fake does not describe, and none was refused | `GARM made no call outside the contract` |
| D9 | The second job gets every layer of its image from the node: the cache answered both jobs for the same layers, and each is a whole file of the cache that was there before the second job asked | `the second job got every layer of its image from the node` |

Where D stops is written at the top of `github_fake.ts`: the runner agent in the VM gets an invented
configuration and never takes a job. And the fake forgets a runner when its job is over, because we believe
GitHub does: GARM v0.2.2 does not ask for it. That a real job runs, on the real GitHub, is the canary:
`.github/workflows/runner-canary.yml`, which runs group C in two real jobs.

## E. Pins

| | Property | How it is tested |
|---|---|---|
| E1 | Everything that is downloaded is a pin with a checksum, and Renovate finds every pin | `unit.test.ts`: `Renovate finds every pin, with where its releases are`, `every version in pins.yml is one that Renovate finds, and has a checksum beside it`, `nothing of the image is taken by a name that moves` |
| E2 | Nothing on the node follows the releases by itself | `unit.test.ts`: `nothing on the node follows the releases by itself`; B16 |
| E3 | The cache of images mirrors ghcr.io alone and holds no credential; the canary pulls the image that the pins name | `unit.test.ts`: `the cache of images mirrors ghcr.io alone, and holds no credential`, `the canary pulls the image that the pins name, by its digest` |
