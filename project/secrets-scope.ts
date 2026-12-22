/**
 * Which commits gitleaks reads. In CI, every commit of every branch: the history is the product.
 * On a person's computer (the pre-push hook), only the commits of HEAD that no remote has yet, which
 * are the commits a push would publish: a branch someone else left in this clone, never pushed,
 * must not stop this push.
 */
export function logOptions(ci: boolean): string {
    return ci ? "--all" : "HEAD --not --remotes";
}
