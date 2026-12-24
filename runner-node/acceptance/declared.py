"""What was declared for the node: the defaults of the role, the pins, and the overrides of the admin if any.

The tests compare the node with this, so they read the same three files that the apply reads, in the same order.
"""

import os

import yaml  # it comes with Ansible, which the bootstrap installs

HERE = os.path.dirname(os.path.abspath(__file__))
OVERRIDES = "/etc/runner-node/overrides.yml"
PREFIX = "runner_node_"


def declared(overrides: str = OVERRIDES) -> dict:
    values: dict = {}
    for path in (os.path.join(HERE, "..", "roles", "runner_node", "defaults", "main.yml"), os.path.join(HERE, "..", "pins.yml"), overrides):
        if path == overrides and not os.path.exists(path):
            continue
        with open(path, encoding="utf-8") as file:
            values.update(yaml.safe_load(file) or {})
    unknown = [name for name in values if not name.startswith(PREFIX)]
    if unknown:
        raise SystemExit(f"declared: names that are not of the role: {unknown}")
    return {name[len(PREFIX):]: value for name, value in values.items()}
