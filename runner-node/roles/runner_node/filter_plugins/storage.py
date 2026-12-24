"""The size of the storage of the jobs: a share of the space that is free when the node is first prepared.

A rule and not a number, because the role does not know the disk of the node. It is applied once: the answer is
written on the node, and a later apply reads it there and never measures again.
"""

MIB = 1024 * 1024


def free_bytes_of_df(output: str) -> int:
    """The free bytes that `df --block-size=1 --output=avail <folder>` printed: a heading, then one number."""
    lines = output.split()
    if len(lines) != 2 or lines[0] != "Avail" or not lines[1].isdigit():
        raise ValueError(f"not the output of df --block-size=1 --output=avail for one folder: {output!r}")
    return int(lines[1])


def pool_bytes(free_bytes: int, share_percent: int) -> int:
    """The share of the free space, down to a whole MiB. Integers alone: the same input gives the same size."""
    if not 1 <= share_percent <= 99:
        raise ValueError(f"the share must be between 1 and 99 percent, not {share_percent}")
    size = free_bytes * share_percent // 100 // MIB * MIB
    if size < 20 * 1024 * MIB:
        raise ValueError(f"{share_percent}% of the {free_bytes} free bytes is under 20 GiB: too small for the image and one job")
    return size


class FilterModule:
    def filters(self):
        return {"free_bytes_of_df": free_bytes_of_df, "pool_bytes": pool_bytes}
