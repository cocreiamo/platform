import assert from "node:assert/strict";
import { test } from "node:test";
import { destroyedBy, refusals, wordFor } from "./destroys.ts";
import type { Planned } from "./look.ts";
import { declarationOf, stackOf } from "./request.ts";

const record = (key: string, ...done: string[]): Planned => ({ what: `cloudflare_dns_record.this["${key}"]`, done, resource: true });
const DECLARED = "version: 1\ndomain:\n  name: example.com\n  records: {}\n";

test("a word is the component and the name that the thing has in resources.yaml, whatever the supplier calls it", () => {
    assert.equal(wordFor("domain", 'cloudflare_dns_record.this["shop"]'), "domain.shop");
    assert.equal(wordFor("vitals", 'cloudflare_workers_route.this["vitals.example.com"]'), "vitals.vitals.example.com");
    assert.equal(wordFor("vitals", 'cloudflare_dns_record.this["vitals.example.com"]'), "vitals.vitals.example.com", "one word for the two things that make the vitals of a domain");
    assert.equal(wordFor("domain", 'module.zone.cloudflare_dns_record.this["shop"]'), "domain.shop");
    // A thing with no name of its own: the component alone. A number is a position, and can become another thing.
    assert.equal(wordFor("storage", "cloudflare_r2_bucket.this"), "storage");
    assert.equal(wordFor("storage", "cloudflare_r2_bucket.this[0]"), "storage");
    assert.equal(wordFor("domain", "a resource without an address"), "domain");
});

test("what a plan destroys: what it deletes and what it makes again, never what it creates, changes or takes over", () => {
    const planned = [record("new", "create"), record("changed", "update"), record("adopted", "import"), record("renamed", "move"), record("gone", "delete"), record("again", "delete", "create"), record("again-the-other-way", "create", "delete"), { what: "output zone", done: ["delete"], resource: false }];
    assert.deepEqual(destroyedBy("domain", planned).map(({ word }) => word), ["domain.gone", "domain.again", "domain.again-the-other-way"]);
});

test("a plan that destroys nothing asks for no word", () => {
    assert.deepEqual(refusals({ domain: [record("new", "create"), record("changed", "update")], vitals: [] }, [], true), []);
    assert.deepEqual(refusals({}, [], true), []);
});

test("a plan that destroys what no word names is refused, and the refusal says what to write", () => {
    const found = refusals({ domain: [record("shop", "delete"), record("mail", "delete", "create"), record("new", "create")] }, [], false);
    assert.deepEqual(found, [
        'The plan of domain would destroy cloudflare_dns_record.this["shop"], and resources.yaml does not say so.',
        'The plan of domain would destroy cloudflare_dns_record.this["mail"], and make it again, and resources.yaml does not say so.',
        "If that is meant, write in resources.yaml `destroys: [domain.mail, domain.shop]`, beside the words that are there. If it is not, the declaration differs from what is online: correct it.",
    ]);
});

test("each thing needs its own word: one word does not cover another name, another component or the whole component", () => {
    const plans = { domain: [record("shop", "delete"), record("mail", "delete")] };
    assert.equal(refusals(plans, ["domain.shop"], false).length, 2, "mail has no word");
    assert.match(refusals(plans, ["domain.shop"], false)[0]!, /"mail"/);
    for (const words of [["domain"], ["vitals.shop", "vitals.mail"], ["domain.sho", "domain.mai"], ["domain.shop.", "domain.mail."], ["domain.*"]]) {
        assert.equal(refusals(plans, words, false).length, 3, words.join(" "));
    }
    assert.deepEqual(refusals(plans, ["domain.shop", "domain.mail"], true), []);
});

test("an empty file is the plan that destroys everything, and it is refused whole", () => {
    const everything = ["www", "mail-server", "who-may-send-mail"].map((key) => record(key, "delete"));
    const found = refusals({ domain: everything }, [], false);
    assert.equal(found.length, 4);
    assert.match(found.at(-1)!, /destroys: \[domain\.mail-server, domain\.who-may-send-mail, domain\.www\]/);
});

// The exception has an end: the change after the destroy takes the word away.
test("on a pull request, a word that the plan does not use is refused: it would let a later change destroy unread", () => {
    const plans = { domain: [record("shop", "delete")], vitals: [] };
    assert.deepEqual(refusals(plans, ["domain.shop", "domain.old"], true), ["resources.yaml says `destroys: domain.old`, and the plan destroys nothing of that name: take the word away. Left there, it would let a later change destroy it unread."]);
    assert.equal(refusals({ domain: [], vitals: [] }, ["vitals.vitals.example.com"], true).length, 1);
    // On main the plan of each component is read alone, just before its apply: the words of the others are not its business.
    assert.deepEqual(refusals({ domain: [record("shop", "delete")] }, ["domain.shop", "vitals.vitals.example.com"], false), []);
});

test("resources.yaml takes the words, refuses what is not one, and none of them reaches a component", () => {
    assert.deepEqual(declarationOf(`${DECLARED}destroys: [domain.shop, vitals.vitals.example.com, storage]\n`).destroys, ["domain.shop", "vitals.vitals.example.com", "storage"]);
    assert.equal(declarationOf(DECLARED).destroys, undefined);
    for (const wrong of ["destroys: everything", "destroys: [Domain.shop]", "destroys: [domain.shop, domain.shop]", "destroys: ['domain.shop; rm']", "destroys: [domain.]", "destroys: [1]", "destroys: { domain: shop }"]) {
        assert.throws(() => declarationOf(`${DECLARED}${wrong}\n`), /resources.yaml is not right:\n {2}- destroys/, wrong);
    }
    const stack = JSON.stringify(stackOf(`${DECLARED}destroys: [domain.shop]\n`, { id: "42", name: "cocreiamo/example" }, {}));
    assert.doesNotMatch(stack, /destroys|domain\.shop/);
});
