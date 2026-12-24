#!/usr/bin/python
"""One thing of Incus (a storage pool, a network, a project, a profile) as it is declared.

Incus has no module among those that come with Ansible. This one asks the local Incus through `incus query`, which
speaks its REST API: it makes the thing when it is missing, and changes only the settings that are declared and
differ. It never deletes. In check mode it says what it would do and does nothing.
"""

import json

from ansible.module_utils.basic import AnsibleModule

DOCUMENTATION = r"""
module: incus_resource
short_description: Make one thing of the local Incus as declared
options:
  path:
    description: The address of the thing in the API, such as /1.0/networks/jobs0.
    type: str
    required: true
  collection:
    description: The address where such a thing is created, such as /1.0/networks.
    type: str
    required: true
  definition:
    description: What is declared, name, driver or type, description, config, devices. Only what is here is compared.
    type: dict
    required: true
"""


def query(module, method, path, data=None):
    command = [module.get_bin_path("incus", required=True), "query", "--wait", "--request", method, path]
    if data is not None:
        command += ["--data", json.dumps(data)]
    return module.run_command(command)


def as_incus_writes(definition):
    """Every setting of Incus is a string. A number that is declared is the same setting, written as Incus writes it."""
    written = dict(definition)
    if "config" in written:
        written["config"] = {name: str(value) for name, value in written["config"].items()}
    if "devices" in written:
        written["devices"] = {device: {name: str(value) for name, value in settings.items()} for device, settings in written["devices"].items()}
    return written


def declared_part(definition, current):
    """What the current thing says about the settings that are declared: the two can then be compared."""
    part = {}
    for key, wanted in definition.items():
        if isinstance(wanted, dict):
            part[key] = {name: (current.get(key) or {}).get(name) for name in wanted}
        else:
            part[key] = current.get(key)
    return part


def main():
    module = AnsibleModule(
        argument_spec={
            "path": {"type": "str", "required": True},
            "collection": {"type": "str", "required": True},
            "definition": {"type": "dict", "required": True},
        },
        supports_check_mode=True,
    )
    path, collection, definition = module.params["path"], module.params["collection"], as_incus_writes(module.params["definition"])

    if module.get_bin_path("incus") is None:
        if module.check_mode:
            module.exit_json(changed=True, diff={"before": {}, "after": definition}, msg="Incus is not installed yet: it would be made")
        module.fail_json(msg="the program incus is missing")

    code, output, error = query(module, "GET", path)
    if code != 0 and "not found" not in error.lower():
        module.fail_json(msg="Incus did not answer for %s: %s" % (path, error.strip()))

    if code != 0:
        if not module.check_mode:
            code, output, error = query(module, "POST", collection, definition)
            if code != 0:
                module.fail_json(msg="Incus refused to make %s: %s" % (path, error.strip()))
        module.exit_json(changed=True, diff={"before": {}, "after": definition})

    current = json.loads(output)
    # What is given when a thing is made and never changes after: not compared, never sent again.
    changeable = {key: value for key, value in definition.items() if key not in ("name", "driver", "type")}
    before = declared_part(changeable, current)
    if before == changeable:
        module.exit_json(changed=False)
    if not module.check_mode:
        code, output, error = query(module, "PATCH", path, changeable)
        if code != 0:
            module.fail_json(msg="Incus refused to change %s: %s" % (path, error.strip()))
    module.exit_json(changed=True, diff={"before": before, "after": changeable})


if __name__ == "__main__":
    main()
