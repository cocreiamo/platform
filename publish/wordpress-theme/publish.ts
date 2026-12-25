import { statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { required } from "../../lib/inputs.ts";
import { Failure, task } from "../../lib/task.ts";
import { quote, step, withHosting } from "../../lib/website-hosting.ts";

/** Asks for the home page, past the caches. Undefined when it is fine, otherwise what is wrong. */
async function problem(home: string, theme: string): Promise<string | undefined> {
    try {
        const answer = await fetch(`${home}/?published=${Date.now()}`, { signal: AbortSignal.timeout(30_000) });
        if (!answer.ok) return `the home page answers ${answer.status}`;
        return (await answer.text()).includes(`/themes/${theme}/`) ? undefined : "the home page does not use this theme";
    } catch (error) {
        return `the home page does not answer: ${(error as Error).message}`;
    }
}

await task(() => withHosting(async ({ server, remote, copy }) => {
    const { THEME_FILES, PREVIEW, COMMIT } = required(["THEME_FILES", "PREVIEW", "COMMIT"]);
    for (const file of ["theme/style.css", "theme/functions.php"]) {
        if (!statSync(join(THEME_FILES, file), { throwIfNoEntry: false })) throw new Failure(`The build wrote no ${file}`);
    }
    const wp = `wp --path=${quote(server.path)}`;
    const option = (name: string) => remote(`${wp} option get ${name} --skip-plugins --skip-themes`, { capture: true }).output.trim();
    const home = option("home");
    // WordPress says which folder the theme is in: the active theme, which with a child theme is the child. No name
    // that the repository has, or once had, finds it. What is sent holds the theme in `theme`, so the active theme
    // is <folder>/theme; any other is not one that a publish wrote, and is not replaced.
    const active = option("stylesheet");
    const theme = /^([^/]+)\/theme$/.exec(active)?.[1];
    if (!theme || theme === "." || theme === "..") throw new Failure(`The active theme of the site is ${active || "not set"}, and this publish replaces only a theme that lives in <folder>/theme. Activate the theme of this repository in WordPress, then publish again`);
    const folder = `${server.path}/wp-content/themes/${theme}`;
    const online = quote(folder);
    const next = quote(`next-${theme}`);
    const previous = quote(`previous-${theme}`);
    // 1: it is not there.
    if (remote(`test -d ${online}`, { accept: [0, 1] }).status === 1) throw new Failure(`The theme folder ${folder} is not on the server`);
    const before = await problem(home, theme);
    if (before) throw new Failure(`Nothing was published, because the site already has a problem: ${before}`);

    await step("Send the theme beside the site and check its PHP", () => {
        remote(`mkdir -p ${next}`);
        copy(["--recursive", "--times", "--perms", "--chmod=D755,F644", "--checksum", "--delete", `${THEME_FILES}/`, `wordpress:next-${theme}/`]);
        // Which commit the folder online is of: for a person on the server. The address is not asked for it.
        remote(`printf '%s\\n' ${quote(COMMIT)} > ${next}/version`);
        remote(`find ${next} -name '*.php' -exec sh -c 'for file; do said=$(php -l "$file" 2>&1) || { echo "$said"; exit 1; }; done' sh {} +`);
    });
    console.log("What changes online:");
    // 1: there are differences.
    remote(`diff -rq ${online} ${next}`, { accept: [0, 1] });
    if (PREVIEW === "true") {
        remote(`rm -r ${next}`);
        return console.log("This was a preview: nothing was published");
    }

    remote(`rm -rf ${previous} && mv ${online} ${previous} && mv ${next} ${online}`);
    // A cache that is off or missing is not a failure.
    remote(`${wp} cache flush; ${wp} litespeed-purge all; true`);
    let after = await problem(home, theme);
    for (let attempt = 0; after && attempt < 2; attempt++) {
        await wait(Number(process.env.PATIENCE ?? 5000));
        after = await problem(home, theme);
    }
    if (after) {
        remote(`mv ${online} ${next} && mv ${previous} ${online}; ${wp} cache flush; ${wp} litespeed-purge all; true`);
        const now = await problem(home, theme);
        throw new Failure(`The previous theme is back, because after publishing ${after}. ${now ? `The site still has a problem: ${now}` : "The site answers again"}`);
    }
    const there = remote(`cat ${online}/version`, { capture: true }).output.trim();
    if (there !== COMMIT) throw new Failure(`The theme folder online is of ${there || "no commit"}, not of ${COMMIT}: something else wrote it during this publish`);
    console.log(`Published: ${home} (${COMMIT})`);
}));
