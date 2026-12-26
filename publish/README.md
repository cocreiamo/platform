# Going back after a wrong publish

A site or a service published here is a Cloudflare Worker, and each publish is a version of it named after the commit.

A site says which commit it serves: the publish writes it in `/.well-known/version`, and then asks the domain of
`resources.yaml` for that file until the answer is the commit it published (`curl https://<domain>/.well-known/version`
asks the same). When the job fails with "does not serve it", the publish happened and the address shows another
version: the domain points to another Worker, a cache stands in front of it, or the site does not answer at
`https://<domain>`. Nothing was taken back. Correct what is wrong and publish again (`do: publish`), or go back:

- **Revert the commit** on `main` of the project: the next publish replaces the wrong version. The slower way, and
  the one that leaves `main` true.
- **`wrangler rollback --name <worker>`**, with your own sign-in: the version before is live in seconds. Then revert
  the commit all the same, or the next publish brings the wrong version back.
