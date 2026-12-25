#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
"""Assemble the public 2 MiB image, leaving its environment erased."""
from pathlib import Path
import struct
import sys

def main(folder):
    root = Path(folder)
    u = (root / "u-boot.bin").read_bytes()
    z = (root / "zImage").read_bytes()
    d = (root / "zero.dtb").read_bytes()
    if not 0 < len(u) <= 0x90000: raise ValueError("U-Boot exceeds its 576 KiB region")
    if not 0 < len(z) <= 0x149000: raise ValueError("Kernel exceeds assigned windows")
    if not 0 < len(d) <= 0x7800: raise ValueError("DTB exceeds its 30 KiB window")
    if u[4:12] != b"eGON.BT0": raise ValueError("Unexpected SPL signature")
    if len(z) < 48 or struct.unpack_from("<I", z, 0x24)[0] != 0x016F2818:
        raise ValueError("Not an ARM zImage")
    if len(d) < 40 or struct.unpack_from(">I", d)[0] != 0xD00DFEED:
        raise ValueError("Invalid FDT")
    if struct.unpack_from(">I", d, 4)[0] != len(d): raise ValueError("FDT length mismatch")
    image = bytearray(b"\xff" * 0x200000)
    image[:len(u)] = u
    t = z[:0x60000]
    tail = z[0x60000:]
    image[0x90000:0x90000+len(t)] = t
    image[0x100000:0x100000+len(tail)] = tail
    image[0x1e9000:0x1e9000+len(d)] = d
    assert len(image) == 0x200000 and image[0xf0000:0x100000] == b"\xff"*0x10000
    assert bytes(image[0x90000:0x90000+len(t)]+image[0x100000:0x100000+len(tail)]) == z
    assert image[0x1e9000:0x1e9000+len(d)] == d
    (root / "spi-recovery.bin").write_bytes(image)
    print(f"U-Boot: {len(u)}/589824; kernel: {len(z)}/1347584; DTB: {len(d)}/30720; image: {len(image)}")

if __name__ == "__main__":
    if len(sys.argv) != 2: raise SystemExit("Usage: pack.py DIST_DIR")
    main(sys.argv[1])
