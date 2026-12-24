"""The range of the bridge of the jobs must be of the bridge alone."""

import ipaddress


def overlapping_routes(routes: list, bridge_network: str, bridge: str) -> list:
    """The destinations of `ip -4 -json route` that overlap the range of the bridge, the bridge's own left out."""
    ours = ipaddress.ip_network(bridge_network, strict=False)
    found = []
    for route in routes:
        if route.get("dev") == bridge or route.get("dst") == "default":
            continue
        if ipaddress.ip_network(route["dst"], strict=False).overlaps(ours):
            found.append(route["dst"])
    return found


class FilterModule:
    def filters(self):
        return {"overlapping_routes": overlapping_routes}
