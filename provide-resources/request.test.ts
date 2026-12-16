import assert from "node:assert/strict";
import { test } from "node:test";
import { stackOf } from "./request.ts";

const project = { repository: "cocreiamo/example", id: "42" };
const RIGHT = "version: 1\ndomain:\n  name: example.com\n  records:\n    shop: { host: shop, type: CNAME, content: shops.example.net }\n";

test("the values reach the component, with the owner and a state of the repository", () => {
    const { components } = stackOf(RIGHT, project) as { components: { terraform: { domain: { vars: object; backend: object } } } };
    assert.deepEqual(components.terraform.domain, {
        vars: { name: "example.com", owner: "cocreiamo/example", records: { shop: { host: "shop", type: "CNAME", content: "shops.example.net" } } },
        backend: { s3: { key: "42/domain.tfstate" } },
    });
});
test("telemetry is on when asked for, at the domain of the project, and off otherwise", () => {
    const vars = (text: string) => (stackOf(text, project) as { components: { terraform: { telemetry: { vars: object } } } }).components.terraform.telemetry.vars;
    assert.deepEqual(vars(`${RIGHT}telemetry: {}\n`), { name: "example.com", enabled: true, owner: "cocreiamo/example" });
    assert.deepEqual(vars(RIGHT), { name: "example.com", enabled: false, owner: "cocreiamo/example" });
    assert.throws(() => stackOf("version: 1\ntelemetry: {}\n", project), /domain/);
});
test("a file that is empty, broken or asks for nothing plans nothing", () => {
    for (const text of ["", "version: 1\n", "version: 1\ndomain: [", "domain: {}"]) assert.throws(() => stackOf(text, project), /resources.yaml is not right/);
});
test("a name written wrong is said, not ignored", () => {
    assert.throws(() => stackOf(RIGHT.replace("host:", "hots:"), project), /domain\.records\.shop: .*\(hots\)/);
    assert.throws(() => stackOf(RIGHT.replace("CNAME", "CNAMES"), project), /CNAME/);
    assert.throws(() => stackOf(`${RIGHT}  owner: cocreiamo/other\n`, project), /\(owner\)/);
});
test("only a mail server has a priority, and always", () => {
    const mail = RIGHT.replace("type: CNAME", "type: MX");
    assert.throws(() => stackOf(mail, project), /priority/);
    assert.throws(() => stackOf(RIGHT.replace("type:", "priority: 1, type:"), project), /priority/);
    stackOf(mail.replace("type:", "priority: 1, type:"), project);
});
test("no instruction for Atmos goes through", () => {
    for (const value of ["!exec whoami", '"!exec whoami"', '"{{ env \\"AWS_SECRET_ACCESS_KEY\\" }}"', '"a !env b {{ . }}"']) {
        assert.throws(() => stackOf(RIGHT.replace("shops.example.net", value), project), /resources.yaml is not right/, value);
    }
    for (const part of ["components: {}", "import: [a]", "terraform: {}", "hooks: {}"]) assert.throws(() => stackOf(`${RIGHT}${part}\n`, project), /not right/, part);
});
