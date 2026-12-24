#!/usr/bin/env python3
"""Starts a virtual machine with the KVM of this machine: ten bytes of code that write "KO" to a port and halt.

    python3 nested_guest.py      prints KO, and nothing else, when the guest ran

job_side.ts calls it, inside a job VM, to prove that a job may start virtual machines of its own. It is Python
because the proof is a handful of ioctl calls on /dev/kvm, and Node has no ioctl. It needs python3, which the image
of a job holds as one of the tools of a job, and no package.
"""

import ctypes
import fcntl
import mmap
import os
import struct
import sys

KVM_GET_API_VERSION = 0xAE00
KVM_CREATE_VM = 0xAE01
KVM_GET_VCPU_MMAP_SIZE = 0xAE04
KVM_CREATE_VCPU = 0xAE41
KVM_SET_USER_MEMORY_REGION = 0x4020AE46
KVM_RUN = 0xAE80
KVM_GET_REGS, KVM_SET_REGS = 0x8090AE81, 0x4090AE82
KVM_GET_SREGS, KVM_SET_SREGS = 0x8138AE83, 0x4138AE84
KVM_EXIT_IO, KVM_EXIT_HLT = 2, 5


def guest() -> bytes:
    # mov $0x3f8,%dx ; mov $'K',%al ; out %al,(%dx) ; mov $'O',%al ; out %al,(%dx) ; hlt
    code = bytes([0xBA, 0xF8, 0x03, 0xB0, ord("K"), 0xEE, 0xB0, ord("O"), 0xEE, 0xF4])
    kvm = os.open("/dev/kvm", os.O_RDWR)
    if fcntl.ioctl(kvm, KVM_GET_API_VERSION) != 12:
        raise SystemExit("the KVM API is not the stable one")
    vm = fcntl.ioctl(kvm, KVM_CREATE_VM, 0)
    memory = mmap.mmap(-1, 0x1000, mmap.MAP_PRIVATE | mmap.MAP_ANONYMOUS, mmap.PROT_READ | mmap.PROT_WRITE)
    memory.write(code)
    address = ctypes.addressof(ctypes.c_char.from_buffer(memory))
    fcntl.ioctl(vm, KVM_SET_USER_MEMORY_REGION, struct.pack("IIQQQ", 0, 0, 0x1000, 0x1000, address))
    vcpu = fcntl.ioctl(vm, KVM_CREATE_VCPU, 0)
    run = mmap.mmap(vcpu, fcntl.ioctl(kvm, KVM_GET_VCPU_MMAP_SIZE), mmap.MAP_SHARED, mmap.PROT_READ | mmap.PROT_WRITE)

    sregs = bytearray(fcntl.ioctl(vcpu, KVM_GET_SREGS, bytes(0x138)))
    struct.pack_into("Q", sregs, 0, 0)        # cs.base
    struct.pack_into("H", sregs, 8 + 4, 0)    # cs.selector: real mode, segment zero
    fcntl.ioctl(vcpu, KVM_SET_SREGS, bytes(sregs))
    regs = bytearray(fcntl.ioctl(vcpu, KVM_GET_REGS, bytes(0x90)))
    struct.pack_into("Q", regs, 16 * 8, 0x1000)  # rip
    struct.pack_into("Q", regs, 17 * 8, 0x2)     # rflags
    fcntl.ioctl(vcpu, KVM_SET_REGS, bytes(regs))

    said = b""
    for _ in range(8):
        fcntl.ioctl(vcpu, KVM_RUN, 0)
        reason = struct.unpack_from("I", run, 8)[0]
        if reason == KVM_EXIT_IO:
            direction, size, port, count, offset = struct.unpack_from("BBHIQ", run, 32)
            if (direction, size, port, count) != (1, 1, 0x3F8, 1):
                raise SystemExit(f"the guest wrote where it was not told to: {(direction, size, port, count)}")
            said += run[offset:offset + 1]
        elif reason == KVM_EXIT_HLT:
            return said
        else:
            raise SystemExit(f"the guest left with reason {reason} after saying {said!r}")
    raise SystemExit(f"the guest did not halt after saying {said!r}")


if __name__ == "__main__":
    sys.stdout.write(guest().decode("ascii"))
