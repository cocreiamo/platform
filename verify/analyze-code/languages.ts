// What CodeQL analyses in a project: the languages of the files that git tracks, without the code of others.

export interface CodeqlLanguage {
    language: string;
    /** none reads the files as they are; Go is built by CodeQL itself. */
    "build-mode": "none" | "autobuild";
}

// The languages that CodeQL reads without a build of ours, by the names of their files.
const LANGUAGES: { language: string; "build-mode": CodeqlLanguage["build-mode"]; files: RegExp }[] = [
    { language: "actions", "build-mode": "none", files: /^\.github\/workflows\/[^/]+\.ya?ml$|(?:^|\/)action\.ya?ml$/ },
    { language: "csharp", "build-mode": "none", files: /\.cs$/ },
    { language: "go", "build-mode": "autobuild", files: /\.go$/ },
    { language: "java-kotlin", "build-mode": "none", files: /\.(?:java|kt|kts)$/ },
    { language: "javascript-typescript", "build-mode": "none", files: /\.(?:[cm]?[jt]s|[jt]sx|vue)$/ },
    { language: "python", "build-mode": "none", files: /\.py$/ },
    { language: "ruby", "build-mode": "none", files: /\.rb$/ },
    { language: "rust", "build-mode": "none", files: /\.rs$/ },
];

/** The languages of these files, in a fixed order, leaving out the files that a copied pattern covers. */
export function codeqlLanguages(files: string[], copied: string[]): CodeqlLanguage[] {
    const theirs = copied.map((each) => new RegExp(each));
    const ours = files.filter((file) => !theirs.some((each) => each.test(file)));
    return LANGUAGES.filter(({ files: names }) => ours.some((file) => names.test(file))).map(({ language, "build-mode": mode }) => ({ language, "build-mode": mode }));
}

/** The lines of a `.copied` file as the paths-ignore globs of CodeQL, from the root of the repository. */
export function ignoredPaths(text: string, folder: string): string[] {
    const prefix = folder === "." ? "" : `${folder}/`;
    return text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "" && !line.startsWith("#"))
        .map((line) => `${prefix}${line.replace(/^\//, "")}`.replace(/\/$/, "/**"));
}
