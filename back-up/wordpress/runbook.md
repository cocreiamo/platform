# Backup of a WordPress site

Every night a job copies the database and the files of the site, encrypts them and stores them away from the hosting.
Each month has an archive of its own, which keeps a copy of every day for a year. Each new copy is read back before it is trusted.

- **Nobody can change or delete a copy for 30 days**, not even the job that writes it: the bucket refuses. After a year the bucket lets it go.
- **When a month begins, the copy is brought to life** on a machine of GitHub that lives for some minutes and has no way out to the
  internet: database, WordPress, home page. The same happens at every run by hand. If it does not open, the run fails and GitHub writes.

A person who asks to be forgotten stays in the copies until they expire: say so in the privacy notice of the site.

| What | Where | If it is lost |
| --- | --- | --- |
| `WEBSITE_HOSTING_SSH_KEY`, the private key that enters the hosting | Secret of the GitHub organization, given to chosen repositories | Make another one: [change the key](#change-the-ssh-key) |
| `WEBSITE_BACKUP_PASSWORD`, which decrypts the copies | The same, **and the password manager** | Every copy is lost. GitHub never shows it again: the password manager is the only place to read it |
| The credentials of the storage | Nowhere: the credential broker makes them for each job, for one hour | Nothing to do |

The key is named after what it opens, not after the backup: other jobs that need the hosting use the same one.

## Activate it for a site

1. Add the public key to the hosting, if it is not there yet.
2. Give the repository of the site access to the two secrets, in the settings of the organization under *Secrets and variables*, *Actions*.
3. Read the key of the server with `ssh-keyscan -p <port> -t ed25519 <host>` and compare its fingerprint (`ssh-keygen -lf -`) with the one that the provider shows.
4. Add `.github/workflows/back-up-website.yml`. The repository must be private: this file says where the site lives.

```yaml
name: Back up website
on:
  schedule: [{ cron: "23 3 * * *" }]
  workflow_dispatch:
    inputs:
      restore:
        description: "Leave empty to make a copy. To restore one beside the site: its day (2026-12-31) or latest"
permissions: {}
jobs:
  back-up:
    if: ${{ !inputs.restore }}
    permissions: { id-token: write }
    uses: cocreiamo/platform/.github/workflows/back-up-wordpress-database-and-files-offsite.yml@<commit> # <version>
    with:
      address: ssh://user@host:port/folder/of/wordpress
      host-key: ssh-ed25519 AAAA...
    secrets:
      WEBSITE_HOSTING_SSH_KEY: ${{ secrets.WEBSITE_HOSTING_SSH_KEY }}
      WEBSITE_BACKUP_PASSWORD: ${{ secrets.WEBSITE_BACKUP_PASSWORD }}
  restore:
    if: ${{ inputs.restore }}
    permissions: { id-token: write }
    uses: cocreiamo/platform/.github/workflows/restore-wordpress-database-and-files-beside-site.yml@<commit> # <version>
    with:
      address: ssh://user@host:port/folder/of/wordpress
      host-key: ssh-ed25519 AAAA...
      day: ${{ inputs.restore }}
    secrets:
      WEBSITE_HOSTING_SSH_KEY: ${{ secrets.WEBSITE_HOSTING_SSH_KEY }}
      WEBSITE_BACKUP_PASSWORD: ${{ secrets.WEBSITE_BACKUP_PASSWORD }}
```

5. Run it once by hand: it makes the copy and brings it to life. A backup that nobody restored is a hope.

When a night fails, GitHub writes to the person who last changed the schedule.

## Restore

1. Run *Back up website* by hand and write the day, or `latest`. The site is not touched: the copy arrives in a new folder
   `restored-<repository>-<day>` in the home of the hosting, outside what visitors can open.
2. Enter the hosting over SSH and take what is needed.
   - One file: copy it from `files/` to the site.
   - The database: `wp db import ~/restored-<repository>-<day>/wordpress-database.sql`, from the folder of the site.
     It replaces everything written after that day, orders and comments included. Run `wp db export ~/before-restore.sql` first.
3. Delete the folder: it holds personal data and the password of the database.

## Change the SSH key

1. `ssh-keygen -t ed25519 -N '' -C website-hosting -f /dev/shm/key`
2. Add `/dev/shm/key.pub` to the hosting, beside the old one.
3. `gh secret set WEBSITE_HOSTING_SSH_KEY --org <organization> --repos <the same repositories> < /dev/shm/key`, then delete both files.
4. Run the backup of each site. When they pass, remove the old key from the hosting.

## Hand a site over to somebody else

On shared hosting, sites under the same user are opened by the same key: who can change the workflows of one repository can reach them all.
Before the repository or the access to it goes to somebody else:

1. Remove the repository from the two secrets.
2. Move the site to a hosting user of its own.
3. Change the SSH key.
