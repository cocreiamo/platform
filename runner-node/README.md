# Runner node

Turns one bare-metal machine into a place where GitHub Actions jobs run: each job gets a virtual machine that
nobody used before, and the machine is destroyed when the job ends.

It is one pool, for any organization. Nothing on the node carries the name of an organization: an organization is
registered on it by hand, and unregistered the same way.

It is not a runner of GitHub, and it is not as safe as one. [What is not protected](#what-is-not-protected) says
where.

## What is in here

| You want to | Read or run |
|---|---|
| Prepare a machine | [`bootstrap.sh`](bootstrap.sh), below: one command, with a dry run |
| Know what the apply does | [`roles/runner_node/tasks/main.yml`](roles/runner_node/tasks/main.yml), eight steps in order |
| Change the size or the number of the job VMs, or how many stand ready | [`roles/runner_node/defaults/main.yml`](roles/runner_node/defaults/main.yml) names every value; [The capacity, and the VMs that wait](#the-capacity-and-the-vms-that-wait) |
| Know which versions are installed | [`pins.yml`](pins.yml): everything that is downloaded, each with its checksum |
| Prove that a node is what it must be | [`ACCEPTANCE.md`](ACCEPTANCE.md): the list of tests, and how to run them |
| Prove it in a real job | [`runner-canary.yml`](../.github/workflows/runner-canary.yml) |
| Try all of it on your own computer first | [`throwaway/prove.sh`](throwaway/prove.sh) |

How it works:

- [GARM](https://github.com/cloudbase/garm) asks GitHub whether an organization has jobs waiting. GitHub never calls
  the node: no port is open to the internet, and there is no webhook.
- GARM asks [Incus](https://linuxcontainers.org/incus/) for virtual machines, made from an image that the node
  builds from pinned parts. It keeps the node full of them: a job finds a VM that is started and waiting.
- The runner agent in the VM takes one job. When the job ends, GARM deletes the VM and its disk, and makes another.
- The VM holds the runner agent and Docker, and nothing of a project. A job names the container image it runs in.
- A job reaches the internet. It does not reach the node, private networks, or another job.

## What a node must be

- Ubuntu 26.04 on x86-64, with virtualization on in the firmware (`/dev/kvm` exists).
- Memory for the job VMs, plus 3 GiB. With the default size that is 13.5 GiB, which a machine sold with 16 GB has.
- A root filesystem with free space. The storage of the jobs becomes one file on it, 95% of what is free at the
  first apply. The machine should do nothing else that fills its disk.
- An outbound connection to the internet. No inbound port.
- An admin who can use `sudo`.

The apply refuses a machine that is not ready, before it changes anything, and names everything that is missing.

## Preparing a node

Everything here runs on the node, as the admin.

### 1. The secrets

Three files that the admin makes once. Git never sees them.

| File in `/etc/runner-node/secrets` | What it is | Mode |
|---|---|---|
| `database-passphrase` | GARM encrypts with it what it stores about GitHub. Exactly 32 characters | `0600`, root |
| `jwt-secret` | GARM signs with it the tokens of its own API. 32 characters or more | `0600`, root |
| `admin-password` | The password of the admin of GARM. 16 characters or more | `0600`, root |

One command makes the three, with random values:

    sudo sh -c 'umask 077; mkdir -p /etc/runner-node/secrets; cd /etc/runner-node/secrets;
      openssl rand -hex 16 > database-passphrase; openssl rand -hex 32 > jwt-secret; openssl rand -hex 16 > admin-password'

Keep a copy of `database-passphrase` somewhere else. Without it the database of GARM cannot be read again.

### 2. The dry run, then the apply

`<version>` is a release of this repository, as a tag (`v1.2.3`) or a full commit. It is written twice.

    curl -fsSL https://raw.githubusercontent.com/cocreiamo/platform/<version>/runner-node/bootstrap.sh | sudo bash -s -- <version> --check

The dry run installs Ansible and git from Ubuntu, fetches this folder at that version, and prints every change the
apply would make. It makes none of them. On a new machine it cannot show the changes that need a program that is
not installed yet: those tasks say `skipping`.

The same line without `--check` is the apply:

    curl -fsSL https://raw.githubusercontent.com/cocreiamo/platform/<version>/runner-node/bootstrap.sh | sudo bash -s -- <version>

The first apply takes several minutes, more on a slow connection: it downloads about 800 MB and builds the image
of the jobs. It ends with a line like this, and `failed=0` is what matters:

    localhost : ok=60 changed=30 unreachable=0 failed=0 ...

Run it again. The second apply must say `changed=0`.

### 3. The check

    cd /var/lib/runner-node/checkout/runner-node/acceptance
    sudo node host_side.ts
    sudo node github_side.ts

The first reads the node. The second makes real job VMs with a fake GitHub, runs the tests of the job side inside
them, and deletes them: it takes a few minutes and needs no GitHub. Both must end with `fail 0`. Run them before
the first organization is registered, and after every apply. `node` is the Node that the apply installed.

### Changing a value for one node

Write it in `/etc/runner-node/overrides.yml`, with the name it has in
[`defaults/main.yml`](roles/runner_node/defaults/main.yml), then run the dry run and the apply:

    runner_node_slots: 2
    runner_node_idle_vms: 2
    runner_node_vm_memory_mib: 6144

The VMs that stand ready are never more than the slots: the apply refuses the two numbers otherwise. It refuses
a VM too small for the inherited checks as well: "A job VM is never smaller than the inherited checks need",
below. The size of the storage is the exception: it is decided at the first apply and never changed after.

## The GitHub App

One GitHub App serves every organization. A person creates it once, in a browser. The node never does.

1. In the account that will own the App: **Settings**, **Developer settings**, **GitHub Apps**, **New GitHub App**.
2. **GitHub App name**: a name that says what it is and names no organization. **Homepage URL**: the address of
   this folder.
3. **Webhook**: clear **Active**. The App receives nothing.
4. **Permissions**. Repository permissions: **Metadata: Read-only**. Organization permissions: **Self-hosted
   runners: Read and write**. Nothing else, and no event.
5. **Where can this GitHub App be installed?** **Any account**. Then **Create GitHub App**.
6. On the page of the App: note the **App ID**. Under **Private keys**, **Generate a private key**. The browser
   downloads a `.pem` file.
7. Bring the file to the node, without sending it through anything that keeps a copy:

       sudo install -m 0600 -o root -g root <file>.pem /etc/runner-node/secrets/github-app.pem

Whoever holds that key can register runners in every organization that installed the App, and so receive their
jobs. It is the most valuable thing on the node.

## Registering an organization

By hand, with GARM's own commands. The registrations of a node are not in git.

### What an owner of the organization does, in a browser

1. Install the App: on the public page of the App, **Install**, choose the organization, **All repositories**.
   The address of the page that follows ends with a number: `.../settings/installations/<INSTALLATION_ID>`. Give
   that number to the admin of the node.
2. Make the runner group: **Settings** of the organization, **Actions**, **Runner groups**, **New runner group**.
   Name `private-repositories`. Repository access **All repositories**, and leave **Allow public repositories**
   clear. A public repository must never use this capacity: anybody can propose code to one.

### What the admin of the node does

Replace `example-org`, `<APP_ID>` and `<INSTALLATION_ID>`. `3` is the number of slots of the node.

    sudo garm-cli github credentials add --name example-org --description "The runners of example-org" \
      --endpoint github.com --auth-type app --app-id <APP_ID> --app-installation-id <INSTALLATION_ID> \
      --private-key-path /etc/runner-node/secrets/github-app.pem

    sudo garm-cli organization add --name example-org --credentials example-org --random-webhook-secret

    sudo garm-cli scaleset add --org example-org --provider-name incus --name linux-x64-ephemeral \
      --image job --flavor job --runner-group private-repositories --runner-prefix job \
      --min-idle-runners 0 --max-runners 3 --extra-specs '{"disable_updates": true}' --enabled

The scale set makes a VM when a job arrives. The next command gives it the VMs that stand ready, as every apply
does; GARM starts making them at once:

    sudo node /usr/local/lib/runner-node/scale-sets.ts

Then look:

    sudo garm-cli scaleset list
    sudo incus list --project jobs
    sudo journalctl -u garm -n 50

`garm-cli` works for root, which the apply signed in. The sign-in lasts a year; after that,
`sudo garm-cli profile login` asks for the password in `/etc/runner-node/secrets/admin-password`.

The organization now shows the scale set under **Settings**, **Actions**, **Runners**. If the last command is
refused, GitHub said no: the App is not installed, a permission is missing, the runner group does not exist, or
the plan of the organization has no scale sets. The message of GARM carries the answer of GitHub.

## How a workflow asks for the capacity

By the name of the scale set:

    runs-on: linux-x64-ephemeral

In an organization that uses this platform, no workflow writes that: the organization variable
`RUNNER_OF_PRIVATE_REPOSITORIES` names the scale set. [Where a job runs](../lifecycle/README.md) says which
jobs take it, what they are given, and how to turn it on and off.

A job waits at GitHub while every slot is busy. A job on this capacity gets 4 processors, 3.5 GiB of memory and
30 GiB of disk.

## The capacity, and the VMs that wait

Three numbers, in [`defaults/main.yml`](roles/runner_node/defaults/main.yml):

| | Default | What it is |
|---|---|---|
| `runner_node_slots` | 3 | How many job VMs exist at once, whoever asks. Incus refuses one more |
| `runner_node_vm_memory_mib` | 3584 | The memory of each, with 4 processors (`runner_node_vm_vcpus`) |
| `runner_node_idle_vms` | 3 | How many VMs stand ready before any job asks |

**The slots are a trade.** The apply refuses a machine where the slots, each with its VM full, do not leave 2 GiB
to the node and 1 GiB to the cache of ZFS. A machine of 16 GB holds 3 VMs of 3.5 GiB (13824 of its 15374 MiB) or
4 of 3 GiB (15360, so a kernel that counts a few MiB less is refused). The default is 3 VMs of 3.5 GiB. A job that
needs more than its VM has is killed by the kernel of that VM; a node for such jobs gets fewer slots in its
overrides.

**A job VM is never smaller than the inherited checks need.** A check that every project inherits says what one
worker of it costs ([`inherited/costs.ts`](../inherited/costs.ts)), and refuses to start on a machine with less.
The hungriest is `measure-pages`, one Chrome under Lighthouse: 1200 MiB. A job VM has taken about 1100 MiB before
a check starts (its kernel and system, Docker, the runner agent, the container of the job, what the earlier steps
left: measured in a real job, [`job-needs.ts`](job-needs.ts) says how and how to measure it again), and the check
keeps a reserve of 512 MiB and a tenth of what is free. So the smallest VM is 3003 MiB, and the apply refuses a
smaller one, in an override too, with the name of the check. From v9.5.0 the default was 4 VMs of 2816 MiB, one
job more at a time: `measure-pages` found 1717 MiB free there and was refused in every job, and nothing compared
the two numbers. Now [`job-needs.test.ts`](job-needs.test.ts) holds the default to the costs, and
[`job-needs.yml`](job-needs.yml), which a command writes from them, gives the apply its number. 4 VMs of 3 GiB
would pass by 62 MiB on a measure taken once, and by 14 MiB on the machine: too little to be a default. A node
whose jobs run no inherited check, such as the throwaway VM of the proof, writes a lower
`runner_node_vm_memory_least_mib` in its overrides, and by that says so.

**The node is always full.** A VM takes a minute or more to be made, started and joined to GitHub, and a job
that takes half a minute waited for that every time. So GARM keeps VMs started and waiting
(its `min-idle-runners`): a job that finds one starts at once, and GARM makes the next one meanwhile. The default
keeps as many as the slots, so every slot holds a VM that runs a job or a VM that waits for one. When more jobs
arrive at once than there are slots, the others wait at GitHub as before, for a slot to make its next VM.

What a VM that waits costs: no processor, the disk that its start wrote (the disk is thin), and the memory that
it has touched, a part of its size. The apply already counts every slot as a full VM, so a node that passes it has
the memory for a full node, waiting or working. `runner_node_idle_vms: 0` gives back the node that makes every VM
when its job arrives.

**A VM that waited is used once, like any other.** GARM makes every runner for one job, with a just-in-time
configuration of GitHub ("These self-hosted runners perform at most one job before being automatically removed",
GitHub, secure use of Actions), and destroys the VM when GitHub says that the job is over
(`workers/scaleset/scaleset_helper.go` of GARM, `HandleJobsCompleted`). It keeps
`min-idle-runners` plus the jobs that GitHub assigned, never more than `max-runners`
(`workers/scaleset/scaleset.go`, `targetRunners`), and counts as usable only a runner that waits, runs a job or
is being made: one whose job ended is replaced, never given a second job (`usableRunnerCount`).

**A VM that waits does not expire, and does not outlive its image.** GARM gives a VM 20 minutes to join GitHub
and takes it away when it has not (`reapTimedOutRunners`); one that joined waits as long as it must. When GitHub
forgets a runner, GARM destroys its VM and makes another (`consolidateRunnerState`). The build of the image,
every week and when a release changes what the image is made of, first destroys every VM that waits and lets GARM
make them again from the new image: no VM waits longer than a week on a node whose weekly build works. An apply
that changes the size of a job does the same. A VM that runs a job is never touched: it ends with its job.

The numbers are of the node, not of a registration. Every apply, and the build of the image when it ends, holds
every scale set to them: `max-runners` is the slots, and `min-idle-runners` its share of the VMs that stand
ready. A number changed by hand comes back at the next apply. By hand:

    sudo node /usr/local/lib/runner-node/scale-sets.ts --check     # what would change
    sudo node /usr/local/lib/runner-node/scale-sets.ts             # hold every scale set to the numbers of the node
    sudo node /usr/local/lib/runner-node/scale-sets.ts --replace   # destroy the VMs that wait; GARM makes new ones
    sudo node /usr/local/lib/runner-node/scale-sets.ts --hold      # destroy them and keep none, until the second line

## The environment of a job is its container

The node does not decide what a job finds. The VM of a job holds the runner agent of GitHub, Docker Engine, and
what the cloud image of Ubuntu brings. No compiler, no browser, no tool of a project. A job names its environment
itself, as on a runner of GitHub, with an image pinned by its digest:

    jobs:
      build:
        runs-on: linux-x64-ephemeral
        container: ghcr.io/example-org/build@sha256:<digest>

The user of the job may use Docker. That is root in the VM; the VM is the wall, and it is destroyed after the job.
A container leaves the VM by the address of the VM, so the rules of the network hold for it as for the job: the
acceptance tests run the same refusals again from inside a container.

### The cache of images

A new VM holds no image, so every job would download its image from the internet. The node keeps what was
downloaded: the registry of the [Distribution](https://distribution.github.io/distribution/) project, run as a
pull-through cache, which is its documented way
([Registry as a pull through cache](https://distribution.github.io/distribution/recipes/mirror/)): "it pulls the
image from the public Docker registry and stores it locally before handing it back to you. On subsequent requests,
the local registry mirror is able to serve the image from its own storage."

- **It mirrors ghcr.io, and nothing else.** The same page: "It's currently possible to mirror only one upstream
  registry at a time." The images of the jobs are public images of ghcr.io, so the node runs one registry, for
  ghcr.io. An image of Docker Hub or of another registry still arrives, from the internet, every time.
- **It holds no credential.** It gives a job what anybody can fetch. A private image does not come through it:
  the cache is asked, says no, and Docker asks ghcr.io itself with the login of the job.
- **Only a job VM reaches it.** It listens on the address of the bridge of the jobs, port 5000
  (`runner_node_mirror_port`). It is the second port of the node that a job reaches, beside GARM's.
- **It deletes by itself.** The registry removes each thing 168 hours after it fetched it
  (`runner_node_mirror_keep_hours`, the `ttl` of the registry). The registry has no limit of size of its own: the
  limit is the quota of the ZFS dataset it lives in, 20 GiB (`runner_node_mirror_quota_gib`), in the storage of
  the jobs and not on the root filesystem. When the cache cannot store or does not answer, Docker asks ghcr.io.
- **A job cannot write to it.** A registry in this mode takes no push.

How Docker in the VM is pointed at it needs a plain word. The setting of Docker for a mirror is `registry-mirrors`,
and it is for Docker Hub alone. Docker: "It's currently not possible to mirror another private registry. Only the
central Hub can be mirrored." ([Registry mirror](https://docs.docker.com/docker-hub/image-library/mirror/)). For
any other registry the mechanism is the one of containerd: a file `hosts.toml` in a folder named after the registry
([Registry host configuration](https://github.com/containerd/containerd/blob/main/docs/hosts.md)): "When host(s)
are specified, the hosts will be tried first in the order listed. If all host(s) are tried then server will be
used as a fallback." Docker Engine keeps its images in containerd since version 29 ("The containerd image store is
the default storage backend for Docker Engine 29.0 and later on fresh installations"), and then reads that file
from its own folder: `/etc/docker/certs.d/ghcr.io/hosts.toml`. The image of a job holds it:

    server = "https://ghcr.io"

    [host."http://<address of the bridge>:5000"]
      capabilities = ["pull", "resolve"]

The documentation of Docker does not describe that file; its source does (`daemon/hosts.go`). We tried it with the
pinned Docker: the file in `/etc/docker/certs.d` is read, the same file in `/etc/containerd/certs.d` is not. So
the acceptance tests do not trust it: they pull an image in two job VMs, one after the other, and fail unless the
log of the cache shows that it gave both the same layers, and each layer is a file of the cache that was there
before the second VM asked. A newer Docker that stopped reading the file would fail that test, and jobs would
still get their images, from the internet.

## Checking that a job is isolated

Call [`runner-canary.yml`](../.github/workflows/runner-canary.yml) from a private repository of the organization;
the file starts with the lines to copy. Two jobs run the tests of the job side: the network, the size, nested
virtualization, and that the second job finds nothing of the first. Run it after the registration, then every
week.

On the node, this shows the VMs that wait and those that run a job, never more than the slots. While no job runs
their names are the runners that GARM calls `idle`:

    sudo incus list --project jobs
    sudo garm-cli runner list --all

## Sharing between organizations

Every registered organization may fill the node: the scale set of each has `--max-runners` equal to the slots, and
the project of Incus refuses one VM more than the slots, whoever asks. A job that runs is never stopped for
another.

The VMs that stand ready are another matter: a VM that waits belongs to one organization, and holds its slot. The
node divides them between the scale sets that are enabled, in whole VMs. With one organization it keeps all 4.
With two, each keeps 2 ready, and while one of them has no job the other runs 2 jobs at a time, not 4: the slots
of the first are full of VMs that wait for it. To leave slots that either may take, lower the number in the
overrides: `runner_node_idle_vms: 2` keeps one VM ready for each of two organizations, and two slots free.

The apply writes both numbers on every scale set, so neither is a place to hold one organization back by hand:
what is changed there lasts until the next apply. There are no shares.

## Upgrade

Everything that the node downloads is in [`pins.yml`](pins.yml), as a version and the SHA-256 of the file. An apply
with a version and a checksum that do not match stops at the download.

| What | Who moves it | How it reaches the node |
|---|---|---|
| GARM and its provider | Renovate proposes the version; a person changes the checksums beside it | A new release of this repository, then the dry run and the apply |
| Node, which runs the programs and the tests of the node | The same | The same |
| The runner agent of GitHub in the image | The same | The same: the apply builds the image again when anything it is made from changed |
| The base of the image, an Ubuntu 24.04 cloud image of one day | The same | The same |
| Docker Engine in the image: four packages of Docker for Ubuntu 24.04, the plugin that builds an image among them | The same | The same |
| The registry that keeps the images of ghcr.io | The same | The same |
| Incus, QEMU, ZFS, the kernel | Ubuntu | The updates of the machine, which are the admin's |
| The packages of Ubuntu in the image | Ubuntu: the newest, at every build | The timer `runner-node-image.timer` builds the image again every week |

Where each checksum is published is written beside the pin. For a new version of GARM, read its release notes
first, and copy its database: `sudo cp -a /etc/garm /etc/garm.before`.

The base is not `images:ubuntu/24.04/cloud`, the name that Incus offers: that server keeps only the builds of the
last days, so a build of one day cannot be asked for again a month later. Canonical keeps every dated build of its
cloud image, with its checksum: the node downloads that file and imports it.

Docker Engine is the packages of Docker, not `docker.io` of Ubuntu: Ubuntu gives no way to hold one version, and
Docker publishes each version as a file with a checksum in a signed index. The node downloads the three files,
checks them, and the build installs those files. What they need beside themselves comes from Ubuntu.

A node applies a release when its admin runs the bootstrap with it. Nothing on the node follows the releases by
itself.

An apply stops no job. GARM is restarted when its program or its configuration changed: the VMs are of Incus, and
a job that runs goes on while GARM is away. The VMs that wait were made before the apply, so what is new replaces them: a
new image, in the build itself, and a new size of a job, at the end of the apply. GARM takes away a VM that
waits by first taking its runner away at GitHub, and leaves the VM alone when GitHub refuses because a job just
arrived there. The build needs one slot: it lowers `max-runners` by one while it runs, and waits up to a quarter
of an hour for a job to end when every slot is busy. A VM that runs a job when the size of a job changes keeps
running; Incus applies to it what it can of the new size.

To build the image now:

    sudo systemctl start runner-node-image.service
    sudo journalctl -u runner-node-image.service

### The agent grows old

GitHub: "If you do not update your runner within 63 days of a new major, minor, or patch version becoming
available, the GitHub Actions service will not assign jobs to it"
([Self-hosted runners reference](https://docs.github.com/en/actions/reference/runners/self-hosted-runners)). So
the pinned agent is good until 63 days after the next one comes out, and then the capacity stops.

It does not stop while nobody is looking. The apply and `host_side.ts` ask GitHub which agents exist, and fail
when the pinned one has had a newer one for more than 42 days (`runner_node_agent_max_days_behind`), with this line:

    the pinned runner agent v2.338.2 has had a newer one for 43 days, more than the 42 allowed, and GitHub gives it no job after 63: apply a newer release of this repository

Three weeks are then left. The way out is always the same: Renovate has proposed the newer agent, a release of
this repository holds it, and the admin applies that release. Nothing on the node follows the releases by itself.

## Turning it off, and leaving

Stop taking jobs. Jobs that ask for the capacity then wait at GitHub, so take away the variable of the
organization first. Then destroy the VMs that wait, which GitHub would still give a job to, and stop GARM:

    sudo node /usr/local/lib/runner-node/scale-sets.ts --hold
    sudo systemctl disable --now garm

To take jobs again: `sudo systemctl enable --now garm`, then `sudo node /usr/local/lib/runner-node/scale-sets.ts`.

Unregister one organization. The owner then uninstalls the App and deletes the runner group:

    sudo garm-cli scaleset list
    sudo garm-cli scaleset update <ID> --enabled=false --min-idle-runners 0
    sudo garm-cli scaleset runner list <ID>     # until it is empty: GARM destroys the VMs that wait
    sudo garm-cli scaleset delete <ID>
    sudo garm-cli organization delete example-org
    sudo garm-cli github credentials list
    sudo garm-cli github credentials delete <ID>

Nothing here removes the node itself. It is a machine that does this alone: install it again.

## What is not protected

| What can happen | Why, and what holds it today |
|---|---|
| A job escapes its VM | The wall is KVM and QEMU, as Ubuntu ships them. A flaw there is the node and every later job. Keep the machine updated |
| Whoever takes GARM takes the node | GARM's user is in the group of Incus, which is root in effect. Every job VM reaches GARM's port; what stands there is GARM's own login and the token of each instance |
| Whoever takes the node takes the key of the App | The key is in GARM's database, encrypted with a passphrase that is on the same disk. With it, runners can be registered in every organization that installed the App, and their jobs received |
| One organization starves another | There are no shares, and the VMs that wait for one organization hold their slots from the others. See "Sharing between organizations" |
| A VM waits for days before its job | It holds the configuration of its runner all that time, and gets no update of Ubuntu while it waits. The weekly build of the image replaces every VM that waits; when that build fails, they grow old with the image, and `host_side.ts` fails on the age of the image |
| A node that is full of jobs has no room for the node | The defaults leave the node 2 GiB and the cache of ZFS 1 GiB on a machine of 16 GB, and 1.5 GiB more. Three jobs that each fill their 3.5 GiB leave that and nothing else |
| A job is slow because of another | Processors and memory are limited for each VM. The disk is not: the jobs share its speed |
| A job sends out what it holds | The internet is open to a job. A job that holds a credential runs no code of the project, and that is a rule of the workflows, not of this node |
| Whoever takes the node takes what its jobs are given | With the workflows of the platform every job of a private repository runs here, the ones with credentials too: the key of a hosting, what the brokers give, a token that writes. Root on the node reads the memory and the disk of every VM. The node is trusted as GitHub is for its runners: see "What the runner of an organization is given" in the [README of the platform](../lifecycle/README.md#what-the-runner-of-an-organization-is-given) |
| A job attacks others from the address of the node | Outbound traffic is not limited or logged |
| A job learns internal names | A job asks the name server of its bridge, which asks the resolver of the node. It gets the answer, not the route |
| A job reads its own bootstrap token | Root in the VM can read the configuration that Incus gave that VM. The token is of that instance alone and ends with it |
| The disk of the node fills | The storage file may grow to 95% of what was free at the first apply. What the machine writes elsewhere competes with it |
| The image carries something bad | Its base, the runner agent and Docker Engine are the files that `pins.yml` names, by checksum: whoever changes a pin in this repository changes them. Its packages of Ubuntu are the newest at each build, signed by Ubuntu and not pinned |
| A job is root in its VM | The user of the job may use Docker, which is root. Nothing in the VM is protected from the job; the VM is the wall |
| The container image of a job is bad | The node does not choose it and does not check it. The workflow names it, by a digest: whoever may change the workflow chooses what runs |
| A job learns which images other jobs used | The cache of images answers every job VM, and lists what it holds. It holds public images only |
| A job fills the cache of images | A job can make the cache fetch any public image of ghcr.io. The cache is limited by its quota; when it is full it stores nothing new until the registry deletes what is old, and jobs get their images from the internet meanwhile |
| The cache gives a job a bad layer | Docker checks every layer against the digest it asked for. A tag is another matter: the cache answers a tag with what it last saw, for up to a week. Name images by digest |
| A pinned file was bad when it was pinned | A checksum proves that the file is the same one, not that it is good. The checksums are copied by a person from the publisher: nothing here checks a signature |
| The pinned agent grows too old | GitHub then gives it no job. The apply and the acceptance test fail three weeks before: "The agent grows old" |
| A VM survives a crash of the node | GARM compares its list with Incus when it starts. Not proven here |
| A runner stays listed at GitHub after its job | GARM destroys the VM and counts on GitHub to forget a runner that was made for one job. Not proven here: the fake GitHub forgets it because we believe GitHub does |
| The diagnostic log of a runner is lost | It dies with the VM. The log of the job is at GitHub as always |

There is no wall between organizations beyond the wall between jobs.

## What was proven, and where

| | In a throwaway VM | On a real node | With the real GitHub |
|---|---|---|---|
| The dry run, the apply, a second apply with no change | Yes | Yes | Not needed |
| The host side of [`ACCEPTANCE.md`](ACCEPTANCE.md) | Yes | Yes | Not needed |
| GARM asks Incus for a VM, and deletes it with its disk | Yes, with the fake GitHub | Yes, with the fake GitHub | No: the deletion after a real job was not looked at |
| The job side, inside a VM that GARM made, and again inside a container in that VM | Yes | Yes | No |
| The second job gets the layers of its image from the node | Yes: the log and the files of the cache | Yes | Yes: the image of a job was ready in 68 s the first time and in 44 s the second |
| The cache of images comes back after a restart of the node | No | No | Not needed |
| A job with `container:` runs in its container | Cannot be | Yes | Yes: `Verify` of a private repository |
| The job side, in a real job (the canary) | Cannot be | No | No |
| A registration: the App, its permissions, the runner group, the plan of the organization | Cannot be | Yes | Yes, on the Team plan |
| A real job runs | Cannot be | Yes | Yes |
| An upgrade from the release before, with the storage, the database of GARM and a registration kept | Yes, from v8.1.0 | Yes, from v8.1.0 to v9.1.0 | Not needed |
| An apply is refused when the pinned agent is too far behind | Yes, by hand | No | Not needed |
| Renovate proposes a newer pin, the day and checksum of the image base together, a newer package of Docker, a newer digest of the test image | Cannot be | Cannot be | No: only that its patterns find every pin, and that its transform reads the index of Canonical |
| The default size, 3 VMs of 3.5 GiB | No: the throwaway VM runs 2 of 2 GiB | No | Not needed |
| VMs stand ready before any job, one serves one job and is destroyed, another takes its place: `github_side.ts` as it is now | No | No | No |
| A scale set that was registered before gets the slots and the VMs that stand ready at the apply | No | No | No |
| A real job starts on a VM that waited | Cannot be | No | No |
| The build of the image destroys the VMs that wait, takes its slot, and gives the scale sets their numbers back | No | No | Not needed |
| What a VM that waits costs in memory, how long GitHub keeps a runner that waits, and that GitHub refuses to take away a runner that just got a job | No | No | No: the last is read in the code of GARM, which counts on it |
| What GARM does when Incus refuses a VM over the limit | No | No | No |

The last six lines came with the release that keeps VMs ready, and nothing of them was run on a node or in a
throwaway VM before it was released: what ran is the rules that need no node (`unit.test.ts`). That release also
changed `github_side.ts` and `host_side.ts`, so every "Yes" above them is of the node that made each VM when its
job arrived, and stands for the tests as they were then. The first apply of that release on a node, and the three
test files after it, are the proof that is missing.

"Yes" is two runs of [`throwaway/prove.sh`](throwaway/prove.sh), each from a new guest. One with `FROM=v8.1.0`, on a
machine first prepared with that release: whole, at the commit before the one that wrote this line. One on a clean
machine, at the commit before that: whole but for the check of the cache, which compared what each job was given
whole, and failed because on a slow line Docker gave up on two layers that the cache went on to fetch; the check
was corrected, and the tests of GitHub's side ran again in that guest and passed. Only this page and that check
changed after them. Ubuntu 26.04 under QEMU on a laptop with an AMD
processor, with the same Incus, QEMU and ZFS packages as a node. It is not the node: other hardware, an Intel
processor there, a rotational disk there. The fake GitHub is [`acceptance/github_fake.ts`](acceptance/github_fake.ts);
each call it answers stands with the belief behind it and where the belief was read, and its first lines say where
it stops.

## How it is made

- **One way to apply, and it can be asked first.** Every task says what it would change in a dry run. A task that
  cannot is guarded, with the reason beside it.
- **Nothing is read as "fine" when it is missing.** The secrets, `/dev/kvm`, the memory and the range of the bridge
  are checked together, before the first change.
- **A scale set is registered by hand, and sized by the node.** How many VMs it may make and how many it keeps
  ready are numbers of the node, like the size of a job: one program holds every scale set to them at each apply,
  and takes them back for the time of a build. It asks GARM, and destroys nothing itself.
- **Incus is declared, not scripted.** One file says the storage, the bridge, the project and the size of a job,
  and `incus admin init --preseed` makes Incus hold it: [`incus.yaml.j2`](roles/runner_node/templates/incus.yaml.j2).
  It changes only what differs, and never deletes.
- **The rules of the network are one file**, [`firewall.nft.j2`](roles/runner_node/templates/firewall.nft.j2), loaded
  as one change before Incus starts. They say what a job may reach; everything else is refused with an answer.
- **The names are generic.** `jobs`, `job`, `jobs0`, `garm`. A name of an organization appears in a registration,
  and nowhere on the node before that.
- **TypeScript, run by Node, with no package.** The apply installs one pinned Node, from the archive of
  nodejs.org and not from Ubuntu: one file with one checksum, the version that the repository itself uses, and new
  enough to run TypeScript as it is written. Only the program is unpacked, about 120 MB. The programs of the node
  ([`build-image.ts`](roles/runner_node/files/build-image.ts), [`scale-sets.ts`](roles/runner_node/files/scale-sets.ts)),
  the tests and the fake GitHub import nothing but what Node brings: the node never runs `npm`.
- **The image of a job gets no Node for the tests.** `job_side.ts` is one file, run by the Node that the runner
  agent of GitHub already brings for the actions (`externals/node24`). The cost in the image is zero.
- **What is not TypeScript, and why.**
  - [`bootstrap.sh`](bootstrap.sh): nothing exists on the machine before it.
  - The role: Ansible is YAML. It has no Python of ours any more: no module and no filter. Standard modules and
    the commands of Incus say everything.
  - The few lines that run inside the VM where the image is built, in `build-image.ts`: that VM has bash and
    nothing else yet.
  - [`nested_guest.py`](acceptance/nested_guest.py), 60 lines: it starts a tiny virtual machine with `ioctl` calls
    on `/dev/kvm`, and Node has no `ioctl`. It uses the python3 that the cloud image of Ubuntu brings.
  - [`throwaway/`](throwaway): two shell scripts whose every line is the command line of another program (ssh,
    scp, qemu, git).
