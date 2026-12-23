import assert from "node:assert/strict";
import { test } from "node:test";
import { moveState, type Storage } from "./state.ts";

const STATE = Buffer.from('{"version":4,"serial":7}');

/** A bucket in memory that remembers what was asked of it. `spoil` changes what a write stores. */
function bucket(objects: Record<string, Uint8Array>, spoil: (key: string, bytes: Uint8Array) => Uint8Array = (_, bytes) => bytes) {
    const done: string[] = [];
    const storage: Storage = {
        read: (key) => objects[key],
        write: (key, bytes) => {
            done.push(`write ${key}`);
            objects[key] = spoil(key, bytes);
        },
        remove: (key) => {
            done.push(`remove ${key}`);
            delete objects[key];
        },
    };
    return { storage, objects, done };
}

test("the state gets its new name, and the old one is deleted after the copy", () => {
    const { storage, objects, done } = bucket({ "42/telemetry.tfstate": STATE, "42/domain.tfstate": Buffer.from("other"), "7/telemetry.tfstate": Buffer.from("of another repository") });
    const said = moveState(storage, "42", "telemetry", "vitals");
    assert.deepEqual(Object.keys(objects).sort(), ["42/domain.tfstate", "42/vitals.tfstate", "7/telemetry.tfstate"]);
    assert.deepEqual(objects["42/vitals.tfstate"], STATE);
    assert.deepEqual(done, ["write 42/vitals.tfstate", "remove 42/telemetry.tfstate"]);
    assert.match(said, /Moved 42\/telemetry\.tfstate to 42\/vitals\.tfstate in resources-state: 24 bytes/);
});

test("it refuses, and changes nothing, when the new name has a state already", () => {
    for (const there of [Buffer.from("another state"), STATE, Buffer.alloc(0)]) {
        const { storage, done } = bucket({ "42/telemetry.tfstate": STATE, "42/vitals.tfstate": there });
        assert.throws(() => moveState(storage, "42", "telemetry", "vitals"), /has a 42\/vitals\.tfstate already: nothing was changed/);
        assert.deepEqual(done, []);
    }
});

test("it refuses, and changes nothing, when there is no state to move, when it is empty, or while an apply holds it", () => {
    const missing = bucket({});
    assert.throws(() => moveState(missing.storage, "42", "telemetry", "vitals"), /has no 42\/telemetry\.tfstate/);
    const empty = bucket({ "42/telemetry.tfstate": Buffer.alloc(0) });
    assert.throws(() => moveState(empty.storage, "42", "telemetry", "vitals"), /has no 42\/telemetry\.tfstate/);
    const locked = bucket({ "42/telemetry.tfstate": STATE, "42/telemetry.tfstate.tflock": Buffer.from("{}") });
    assert.throws(() => moveState(locked.storage, "42", "telemetry", "vitals"), /is locked/);
    assert.deepEqual([...missing.done, ...empty.done, ...locked.done], []);
});

test("a copy that differs by one byte keeps the old state", () => {
    const { storage, objects, done } = bucket({ "42/telemetry.tfstate": STATE }, (_, bytes) => Buffer.from(bytes).fill(0, bytes.length - 1));
    assert.throws(() => moveState(storage, "42", "telemetry", "vitals"), /is not the copy of 42\/telemetry\.tfstate that was sent: 42\/telemetry\.tfstate is still there/);
    assert.deepEqual(objects["42/telemetry.tfstate"], STATE);
    assert.deepEqual(done, ["write 42/vitals.tfstate"]);
});

test("a copy that cannot be read back, or an old state that changed meanwhile, keeps the old state", () => {
    const lost = bucket({ "42/telemetry.tfstate": STATE });
    lost.storage.write = () => {};
    assert.throws(() => moveState(lost.storage, "42", "telemetry", "vitals"), /is not the copy/);
    assert.deepEqual(lost.done, []);
    // An apply that ended between the first reading and the second.
    const applied = Buffer.from('{"version":4,"serial":8}');
    const moved = bucket({ "42/telemetry.tfstate": STATE }, (key, bytes) => ((moved.objects["42/telemetry.tfstate"] = applied), bytes));
    assert.throws(() => moveState(moved.storage, "42", "telemetry", "vitals"), /changed while it was copied: it is still there/);
    assert.deepEqual(moved.objects["42/telemetry.tfstate"], applied);
    assert.deepEqual(moved.done, ["write 42/vitals.tfstate"]);
});

test("only the number of a repository and the names of two different components are taken", () => {
    const { storage, done } = bucket({ "42/telemetry.tfstate": STATE });
    assert.throws(() => moveState(storage, "cocreiamo/rossi-www", "telemetry", "vitals"), /not the number of a repository/);
    assert.throws(() => moveState(storage, "42", "../7/telemetry", "vitals"), /not the name of a component/);
    assert.throws(() => moveState(storage, "42", "telemetry", "vitals.tfstate"), /not the name of a component/);
    assert.throws(() => moveState(storage, "42", "telemetry", "telemetry"), /has that name already/);
    assert.deepEqual(done, []);
});
