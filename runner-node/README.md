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
| Change the size or the number of the job VMs | [`roles/runner_node/defaults/main.yml`](roles/runner_node/defaults/main.yml) names every value |
| Know which versions are installed | [`pins.yml`](pins.yml): everything that is downloaded, each with its checksum |
| Prove that a node is what it must be | [`ACCEPTANCE.md`](ACCEPTANCE.md): the list of tests, and how to run them |
| Prove it in a real job | [`runner-canary.yml`](../.github/workflows/runner-canary.yml) |
| Try all of it on your own computer first | [`throwaway/prove.sh`](throwaway/prove.sh) |

How it works, in four lines:

- [GARM](https://github.com/cloudbase/garm) asks GitHub whether an organization has jobs waiting. GitHub never calls
  the node: no port is open to the internet, and there is no webhook.
- For each job, GARM asks [Incus](https://linuxcontainers.org/incus/) for a virtual machine, made from an image that
  the node builds from pinned parts.
- The runner agent in the VM takes one job. When the job ends, GARM deletes the VM and its disk.
- A job reaches the internet. It does not reach the node, private networks, or another job.

## What a node must be

- Ubuntu 26.04 on x86-64, with virtualization on in the firmware (`/dev/kvm` exists).
- Memory for the job VMs, plus 3 GiB. With the default size that is 14 GiB.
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
    runner_node_vm_memory_mib: 6144

The size of the storage is the exception: it is decided at the first apply and never changed after.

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

Then look:

    sudo garm-cli scaleset list
    sudo journalctl -u garm -n 50

`garm-cli` works for root, which the apply signed in. The sign-in lasts a year; after that,
`sudo garm-cli profile login` asks for the password in `/etc/runner-node/secrets/admin-password`.

The organization now shows the scale set under **Settings**, **Actions**, **Runners**. If the last command is
refused, GitHub said no: the App is not installed, a permission is missing, the runner group does not exist, or
the plan of the organization has no scale sets. The message of GARM carries the answer of GitHub.

## How a workflow asks for the capacity

By the name of the scale set:

    runs-on: linux-x64-ephemeral

In an organization that uses this platform, no workflow writes that. The organization sets the variable
`RUNNER_OF_PRIVATE_REPOSITORIES` to `linux-x64-ephemeral`, visible to its private repositories, and every job that
may run there takes it. Taking the variable away brings every job back to GitHub.

A job waits at GitHub while every slot is busy. A job on this capacity gets 4 processors, 3.5 GiB of memory, 30 GiB
of disk, the tools in [`defaults/main.yml`](roles/runner_node/defaults/main.yml) and no Docker: a job that needs
more installs it, in its own VM.

## Checking that a job is isolated

Call [`runner-canary.yml`](../.github/workflows/runner-canary.yml) from a private repository of the organization;
the file starts with the lines to copy. Two jobs run the tests of the job side: the network, the size, nested
virtualization, and that the second job finds nothing of the first. Run it after the registration, then every
week.

On the node, while no job runs, this must be empty:

    sudo incus list --project jobs

## Sharing between organizations

There is no share. Every registered organization may use every free slot, and a job that runs is never stopped
for another. The scale set of each organization has `--max-runners` equal to the slots of the node; the project of
Incus refuses one VM more than the slots, whoever asks.

When one organization keeps the others waiting, lower its maximum:

    sudo garm-cli scaleset list
    sudo garm-cli scaleset update <ID> --max-runners 1

Idle runners start at zero: a job waits for its VM to boot. `--min-idle-runners 1` keeps one VM ready for one
organization, and keeps one slot from all the others.

## Upgrade

Everything that the node downloads is in [`pins.yml`](pins.yml), as a version and the SHA-256 of the file. An apply
with a version and a checksum that do not match stops at the download.

| What | Who moves it | How it reaches the node |
|---|---|---|
| GARM and its provider | Renovate proposes the version; a person changes the checksums beside it | A new release of this repository, then the dry run and the apply |
| Node, which runs the programs and the tests of the node | The same | The same |
| The runner agent of GitHub in the image | The same | The same: the apply builds the image again when this pin changed |
| The base of the image, an Ubuntu 24.04 cloud image of one day | The same | The same |
| Incus, QEMU, ZFS, the kernel | Ubuntu | The updates of the machine, which are the admin's |
| The packages of the image | Ubuntu: the newest, at every build | The timer `runner-node-image.timer` builds the image again every week |

Where each checksum is published is written beside the pin. For a new version of GARM, read its release notes
first, and copy its database: `sudo cp -a /etc/garm /etc/garm.before`.

The base is not `images:ubuntu/24.04/cloud`, the name that Incus offers: that server keeps only the builds of the
last days, so a build of one day cannot be asked for again a month later. Canonical keeps every dated build of its
cloud image, with its checksum: the node downloads that file and imports it.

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
this repository holds it, and the node applies that release, by hand or by the follow below.

### Following the releases

A node can apply each new release by itself. The apply installs a weekly timer for that, **turned off**. An admin
turns it on, on the node, after reading what it means:

    sudo systemctl enable --now runner-node-follow.timer

Every Saturday night it asks this repository for its newest release tag. When that is newer than what the node
is, it fetches the `bootstrap.sh` of that tag and runs it with the tag, as section 2 above does by hand, and then
runs `host_side.ts`. No dry run, and no person in between.

    sudo systemctl disable --now runner-node-follow.timer    # off again
    sudo systemctl start runner-node-follow.service          # once, now
    sudo journalctl -u runner-node-follow.service            # what it did
    systemctl list-units --failed                            # a follow that failed is here

It only goes forward, and an apply by hand of an older version is replaced at the next run. The role never turns
the timer on or off: an apply leaves the choice of the admin as it is.
[What is not protected](#what-is-not-protected) says what the follow trusts.

## Turning it off, and leaving

Stop taking jobs. Jobs that ask for the capacity then wait at GitHub, so take away the variable of the
organization first:

    sudo systemctl disable --now garm

Unregister one organization. The owner then uninstalls the App and deletes the runner group:

    sudo garm-cli scaleset list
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
| One organization starves another | There are no shares. See "Sharing between organizations" |
| A job is slow because of another | Processors and memory are limited for each VM. The disk is not: the jobs share its speed |
| A job sends out what it holds | The internet is open to a job. Give a job on this capacity only what its code may hold |
| A job attacks others from the address of the node | Outbound traffic is not limited or logged |
| A job learns internal names | A job asks the name server of its bridge, which asks the resolver of the node. It gets the answer, not the route |
| A job reads its own bootstrap token | Root in the VM can read the configuration that Incus gave that VM. The token is of that instance alone and ends with it |
| The disk of the node fills | The storage file may grow to 95% of what was free at the first apply. What the machine writes elsewhere competes with it |
| The image carries something bad | Its base and the runner agent are the files that `pins.yml` names, by checksum: whoever changes a pin in this repository changes them. Its packages are the newest of Ubuntu at each build, signed by Ubuntu and not pinned |
| A pinned file was bad when it was pinned | A checksum proves that the file is the same one, not that it is good. The checksums are copied by a person from the publisher: nothing here checks a signature |
| The follow runs, as root, what a release holds | Only when an admin turned it on. It trusts the tags of this repository: whoever can make a release tag runs code as root on the node a week later at most, and nobody reads it first. What holds: the rulesets of the repository on tags ("Only an administrator releases", "Versions never change"), its immutable releases, and the review of every change of `main`. The node checks no signature: it trusts GitHub to serve the repository |
| The follow breaks the node at night | It applies with no dry run. A failed apply leaves the node as far as it got, and the unit failed; the image and the registrations stay |
| The pinned agent grows too old | GitHub then gives it no job. The apply and the acceptance test fail three weeks before: "The agent grows old" |
| A VM survives a crash of the node | GARM compares its list with Incus when it starts. Not proven here |
| A runner stays listed at GitHub after its job | GARM destroys the VM and counts on GitHub to forget a runner that was made for one job. Not proven here: the fake GitHub forgets it because we believe GitHub does |
| The diagnostic log of a runner is lost | It dies with the VM. The log of the job is at GitHub as always |

There is no wall between organizations beyond the wall between jobs.

## What was proven, and where

| | In a throwaway VM | On a real node | With the real GitHub |
|---|---|---|---|
| The dry run, the apply, a second apply with no change | Yes | No | Not needed |
| The host side of [`ACCEPTANCE.md`](ACCEPTANCE.md) | Yes | No | Not needed |
| GARM asks Incus for a VM, and deletes it with its disk | Yes, with the fake GitHub | No | No |
| The job side, inside a VM that GARM made | Yes | No | No |
| The job side, in a real job (the canary) | Cannot be | No | No |
| A registration: the App, its permissions, the runner group, the plan of the organization | Cannot be | No | No |
| A real job runs and its VM is destroyed | Cannot be | No | No |
| The default size, 3 VMs of 3.5 GiB | No: the throwaway VM ran 2 of 2 GiB | No | Not needed |
| What GARM does when Incus refuses a VM over the limit | No | No | No |

"Yes" is one whole run of [`throwaway/prove.sh`](throwaway/prove.sh) from a new guest, on 2026-12-24, at commit
`5d38dcd8b7e4df95db343fee03d8324d12f8c7b8`; only this page changed after it. Ubuntu 26.04 under QEMU on a laptop with an AMD
processor, with the same Incus, QEMU and ZFS packages as a node. It is not the node: other hardware, an Intel
processor there, a rotational disk there. The fake GitHub is [`acceptance/github_fake.ts`](acceptance/github_fake.ts);
each call it answers stands with the belief behind it and where the belief was read, and its first lines say where
it stops.

## How it is made

- **One way to apply, and it can be asked first.** Every task says what it would change in a dry run. A task that
  cannot is guarded, with the reason beside it.
- **Nothing is read as "fine" when it is missing.** The secrets, `/dev/kvm`, the memory and the range of the bridge
  are checked together, before the first change.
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
  ([`build-image.ts`](roles/runner_node/files/build-image.ts), [`follow.ts`](roles/runner_node/files/follow.ts)),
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
    on `/dev/kvm`, and Node has no `ioctl`. It uses the python3 that the image holds as a tool of the jobs.
  - [`throwaway/`](throwaway): two shell scripts whose every line is the command line of another program (ssh,
    scp, qemu, git).
