// The address here is a fake: it answers as we think Cloudflare answers after a deploy. Nobody saw a failure of this
// kind yet, so these are what we expect, not what we learnt: when a real publish shows another behaviour, correct the
// fake and say so here.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Failure } from "../lib/task.ts";
import { proveServed, VERSION_FILE, writeVersion } from "./served.ts";

const NEW = "1111111111111111111111111111111111111111";
const OLD = "0000000000000000000000000000000000000000";

/** An address that gives these answers, one for each question, and the last one for ever. It records what it was asked. */
function address(...answers: (Response | Error)[]) {
    const asked: { url: string; headers: Record<string, string> }[] = [];
    const waited: number[] = [];
    const fake = (async (url: string, options: { headers: Record<string, string> }) => {
        asked.push({ url, headers: options.headers });
        const answer = answers[Math.min(asked.length, answers.length) - 1]!;
        if (answer instanceof Error) throw answer;
        return answer.clone();
    }) as unknown as typeof fetch;
    return { asked, waited, asking: { fetch: fake, wait: async (milliseconds: number) => waited.push(milliseconds), attempts: 4, pause: 7 } };
}
const text = (body: string, status = 200) => new Response(body, { status });

test("the publish writes the commit in one file of the site, and refuses a build that wrote it", () => {
    const built = mkdtempSync(join(tmpdir(), "built-"));
    writeVersion(built, NEW);
    assert.equal(readFileSync(join(built, ".well-known/version"), "utf8"), `${NEW}\n`);
    assert.equal(VERSION_FILE, ".well-known/version");

    const withOne = mkdtempSync(join(tmpdir(), "built-"));
    mkdirSync(join(withOne, ".well-known"));
    writeFileSync(join(withOne, ".well-known/version"), "1.2.3\n");
    assert.throws(() => writeVersion(withOne, NEW), /The build wrote \.well-known\/version/);
});

test("an address that serves the commit is asked once", async () => {
    const { asked, waited, asking } = address(text(`${NEW}\n`));
    await proveServed("https://a.example", NEW, asking);
    assert.equal(asked.length, 1);
    assert.deepEqual(waited, []);
});

test("every question goes past the caches: an address not asked before, and no-cache", async () => {
    const { asked, asking } = address(text(OLD), text(OLD), text(NEW));
    await proveServed("https://a.example", NEW, asking);
    for (const [index, { url }] of asked.entries()) assert.match(url, new RegExp(`^https://a\\.example/\\.well-known/version\\?published=\\d{13}-${index + 1}$`));
    assert.equal(new Set(asked.map((each) => each.url)).size, 3);
    assert.ok(asked.every((each) => each.headers["cache-control"] === "no-cache"));
});

test("an address that still serves the version before is asked again, after a pause, until it serves this one", async () => {
    const { asked, waited, asking } = address(text(OLD), new Error("connection reset"), text("", 503), text(NEW));
    await proveServed("https://a.example", NEW, asking);
    assert.equal(asked.length, 4);
    assert.deepEqual(waited, [7, 7, 7]);
});

test("an address that serves another commit to the end fails the job, and the line says what happened and where to read", async () => {
    const { asked, waited, asking } = address(text(OLD));
    await assert.rejects(proveServed("https://a.example", NEW, asking), (error: Error) => {
        assert.ok(error instanceof Failure, "one line for the reader, not a stack");
        assert.match(error.message, new RegExp(`^The Worker was published with ${NEW}, but https://a\\.example does not serve it: it serves the commit ${OLD}\\. Nothing was taken back\\.`));
        assert.match(error.message, /"Going back after a wrong publish": publish\/README\.md of cocreiamo\/platform$/);
        return true;
    });
    assert.equal(asked.length, 4);
    assert.deepEqual(waited, [7, 7, 7], "no pause after the last question");
});

test("the line tells the cases apart: no such file, an error, no answer, a page in place of the file", async () => {
    const said = async (...answers: (Response | Error)[]) => {
        try {
            await proveServed("https://a.example", NEW, address(...answers).asking);
        } catch (error) {
            return (error as Error).message;
        }
        return "served";
    };
    assert.match(await said(text("Not found", 404)), /it has no \/\.well-known\/version \(404\): it serves a version from before this check, or another Worker/);
    assert.match(await said(text("", 500)), /does not serve it: it answers 500\./);
    assert.match(await said(new Error("getaddrinfo ENOTFOUND a.example")), /it does not answer: getaddrinfo ENOTFOUND a\.example\./);
    // A site that answers every address with its home page.
    const page = await said(text("<!doctype html><title>Home</title>"));
    assert.match(page, /\/\.well-known\/version there is not a commit\./);
    assert.doesNotMatch(page, /doctype/, "what the address answered is not copied into the log");
});
