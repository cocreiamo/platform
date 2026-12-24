import assert from "node:assert/strict";
import { test } from "node:test";
import { stackOf } from "./request.ts";

const project = { id: "42", name: "cocreiamo/example" };
const NOTHING_HELD = {};
const RIGHT = "version: 1\ndomain:\n  name: example.com\n  records:\n    shop: { host: shop, type: CNAME, content: shops.example.net }\n";

test("the values reach the component, with the number and the name of the repository, what its state holds and a state of the repository", () => {
    const { components } = stackOf(RIGHT, project, { domain: ["b", "a"], vitals: ["c"] }) as { components: { terraform: { domain: { vars: object; backend: object } } } };
    assert.deepEqual(components.terraform.domain, {
        vars: { name: "example.com", repository: "42", repository_name: "cocreiamo/example", held: ["a", "b"], records: { shop: { host: "shop", type: "CNAME", content: "shops.example.net" } } },
        backend: { s3: { key: "42/domain.tfstate" } },
    });
});
// Learnt on 2026-12-24: the name was written on every record, a repository was renamed, and its plan refused its own records.
test("a repository is known by its number: its name, which can change, reaches the mark of a record and nothing else", () => {
    const named = (name: string) => stackOf(`${RIGHT}vitals: {}\n`, { id: "42", name }, { domain: ["a"] }) as { components: { terraform: Record<string, { vars: { repository_name?: string } }> } };
    const [before, after] = [named("cocreiamo/example-as-it-was-called"), named("cocreiamo/example")];
    // Take the one value away, and a rename has changed nothing: not the state, not what it holds, not a record.
    for (const stack of [before, after]) for (const component of Object.values(stack.components.terraform)) delete component.vars.repository_name;
    assert.deepEqual(before, after);
    assert.doesNotMatch(JSON.stringify(after), /cocreiamo/);
    assert.throws(() => stackOf(RIGHT, { id: "cocreiamo/example", name: "cocreiamo/example" }, NOTHING_HELD), /number of the repository/);
    for (const name of ["example", "cocreiamo/!exec id", "cocreiamo/{{ . }}", ""]) assert.throws(() => stackOf(RIGHT, { id: "42", name }, NOTHING_HELD), /owner\/name/, name);
});
test("a component whose state was not read holds nothing, and so can take nothing that is online", () => {
    const { components } = stackOf(RIGHT, project, { vitals: ["c"] }) as { components: { terraform: { domain: { vars: { held: string[] } }; vitals: { vars: { held: string[] } } } } };
    assert.deepEqual([components.terraform.domain.vars.held, components.terraform.vitals.vars.held], [[], ["c"]]);
});
test("vitals is on when asked for, at the domain of the project, and off otherwise", () => {
    const vars = (text: string) => (stackOf(text, project, NOTHING_HELD) as { components: { terraform: { vitals: { vars: object } } } }).components.terraform.vitals.vars;
    assert.deepEqual(vars(`${RIGHT}vitals: {}\n`), { name: "example.com", enabled: true, repository: "42", repository_name: "cocreiamo/example", held: [] });
    assert.deepEqual(vars(RIGHT), { name: "example.com", enabled: false, repository: "42", repository_name: "cocreiamo/example", held: [] });
    assert.throws(() => stackOf("version: 1\nvitals: {}\n", project, NOTHING_HELD), /domain/);
});
test("a file that is empty, broken or asks for nothing plans nothing", () => {
    for (const text of ["", "version: 1\n", "version: 1\ndomain: [", "domain: {}"]) assert.throws(() => stackOf(text, project, NOTHING_HELD), /resources.yaml is not right/);
});
test("a name written wrong is said, not ignored", () => {
    assert.throws(() => stackOf(RIGHT.replace("host:", "hots:"), project, NOTHING_HELD), /domain\.records\.shop: .*\(hots\)/);
    assert.throws(() => stackOf(RIGHT.replace("CNAME", "CNAMES"), project, NOTHING_HELD), /CNAME/);
    // What says whose a record is comes from GitHub and from the state, never from the file.
    for (const ours of ["repository: 7", "repository_name: cocreiamo/other", "held: [a]"]) assert.throws(() => stackOf(`${RIGHT}  ${ours}\n`, project, NOTHING_HELD), /domain: .*\((repository|repository_name|held)\)/, ours);
});
test("only a mail server has a priority, and always", () => {
    const mail = RIGHT.replace("type: CNAME", "type: MX");
    assert.throws(() => stackOf(mail, project, NOTHING_HELD), /priority/);
    assert.throws(() => stackOf(RIGHT.replace("type:", "priority: 1, type:"), project, NOTHING_HELD), /priority/);
    stackOf(mail.replace("type:", "priority: 1, type:"), project, NOTHING_HELD);
});
test("no instruction for Atmos goes through", () => {
    for (const value of ["!exec whoami", '"!exec whoami"', '"{{ env \\"AWS_SECRET_ACCESS_KEY\\" }}"', '"a !env b {{ . }}"']) {
        assert.throws(() => stackOf(RIGHT.replace("shops.example.net", value), project, NOTHING_HELD), /resources.yaml is not right/, value);
    }
    for (const part of ["components: {}", "import: [a]", "terraform: {}", "hooks: {}"]) assert.throws(() => stackOf(`${RIGHT}${part}\n`, project, NOTHING_HELD), /not right/, part);
});
