#!/usr/bin/env python3
"""The rules of the role that need no node: they run anywhere, with python3 alone.

    python3 unit.py
"""

import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "roles", "runner_node", "filter_plugins"))
from storage import free_bytes_of_df, pool_bytes  # noqa: E402


class StorageRule(unittest.TestCase):
    def test_the_pool_is_95_percent_of_the_free_space_of_the_fixture(self):
        with open(os.path.join(HERE, "fixtures", "df-root-of-a-node.txt"), encoding="ascii") as file:
            free = free_bytes_of_df(file.read())
        self.assertEqual(894283415552, free)
        size = pool_bytes(free, 95)
        self.assertEqual(849568858112, size)
        self.assertEqual(0, size % (1024 * 1024), "a whole number of MiB")
        self.assertLessEqual(size, free * 95 // 100)
        self.assertGreater(size, free * 95 // 100 - 1024 * 1024)

    def test_the_same_measure_gives_the_same_size(self):
        self.assertEqual(pool_bytes(60_000_000_000, 95), pool_bytes(60_000_000_000, 95))

    def test_an_answer_that_is_not_of_df_is_refused(self):
        for wrong in ("", "Avail\n", "Avail\n12G\n", "Filesystem Avail\n/dev/sda 12\n", "Avail\n1\n2\n"):
            with self.assertRaises(ValueError, msg=repr(wrong)):
                free_bytes_of_df(wrong)

    def test_a_disk_too_small_for_one_job_is_refused(self):
        with self.assertRaises(ValueError):
            pool_bytes(10 * 1024**3, 95)
        with self.assertRaises(ValueError):
            pool_bytes(894283415552, 100)


if __name__ == "__main__":
    unittest.main(verbosity=2)
