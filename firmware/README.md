# Firmware source and build instructions

The public release is a new, sanitized build of the original Orange Pi Zero H2+ SPI recovery design. It uses the same two-region kernel layout as the research article, but changes the menu title to the repository name, removes workstation-specific build settings, and adds conservative checks for removable-media operations. The experimental images and the public build are different artifacts; addresses and hashes in the research article describe the original experimental revisions.

This source tree contains only implementation patches, build configuration, initramfs scripts, image assembly, and the guarded flash procedure. No saved environment, flash dump, Wi-Fi credentials, SSH configuration, machine identifiers, or historical logs are distributed.

## Target and limitations

- **Board:** original Xunlong Orange Pi Zero, Allwinner H2+ (ARMv7), with the fitted 2 MiB Macronix MX25L1606E SPI NOR. Not Orange Pi Zero 2, Zero 2W, Zero 3, PC2, or any other board.
- **Flash geometry:** 2,097,152 bytes, 4 KiB erase sectors.
- **Boot source:** a valid SD-resident SPL takes precedence over SPI; removing the SD after shutdown tests SPI boot.
- **Recovery userspace:** built-in Linux/BusyBox, no network stack, separate UART and USB gadget terminal paths. Physical access to the serial console grants maintenance access; do not attach it to an untrusted host.
- **Validation:** the published build is derived from the physically observed menu10/menu13 configuration. Its public branding and safety changes are newly compiled. The new Linux image reached the branded menu and executed the read-only Info option in QEMU (Orange Pi PC model, direct kernel boot, no disks or network). The new bootloader has not been flashed or tested physically. Flashing, cold boots, bidirectional USB input and destructive media operations must be qualified on sacrificial test hardware. The article's original board tests do not automatically qualify a new binary.

## Components and source

| Component | Pinned source |
|---|---|
| U-Boot | v2024.01, commit 866ca972d6c3cabeaf6dbac431e8e08bb30b3c8e |
| Linux | 6.18.55, source archive SHA-256 f410638061a165c12f42ab871d2f3fcd525515359b5faeee80969cff84524df9 |
| BusyBox | 1.37.0, source archive SHA-256 3311dff32e746499f4df0d5df04d7eb396382d7e108bb9250e7b519b837043a4 |
| ARM toolchain | Arm GNU 13.3.Rel1, arm-none-linux-gnueabihf, GCC 13.3.1 |
| Static BusyBox toolchain | armv7l-linux-musleabihf, GCC 11.2.1 (20211120), musl 1.2.2-git-50-gb76f37fd |
| Static cross-toolchain archive | SHA-256 f49f1a15ec62364ef5e4edb4e3990c0e1d2d1a54c90153b8f3869dad63328a10 |

Upstream source and copyright are attributed in their original files. U-Boot and Linux are predominantly GPL-2.0; BusyBox is GPL-2.0. Project-written shell and Python scripts are GPL-2.0-or-later. The toolchain runtime and musl are subject to their own licenses. The public release provides the corresponding source archives and this repository supplies the patches, configurations and build/assembly scripts. Source links: [U-Boot](https://github.com/u-boot/u-boot/tree/v2024.01), [Linux](https://cdn.kernel.org/pub/linux/kernel/v6.x/), [BusyBox](https://busybox.net/downloads/), [musl](https://git.musl-libc.org/cgit/musl/), exact source revision b76f37fd5625d038141b52184956fb4b7838e9a5 (verified from the Git mirror).

The toolchains are build prerequisites; the source archives do not include proprietary binaries or the original test board's SPI contents.

## Public build evidence (v0.1.0)

| Artifact | Size | Maximum |
|---|---:|---:|
| U-Boot + SPL | 549,408 bytes | 589,824 bytes |
| zImage with embedded initramfs | 1,191,680 bytes | 1,347,584 bytes |
| Linux Device Tree | 30,371 bytes | 30,720 bytes |
| Complete SPI image | 2,097,152 bytes | 2,097,152 bytes |

SHA-256 of spi-recovery.bin: 0d17cc1c1b54902dc588d650fb6c5f277d0653bbed8897f14de5cde9c4f0d727.

The image assembly was checked against the exact U-Boot, kernel and Device Tree bytes. The entire persistent environment window is erased. Device Tree property readback confirms USB PHY0 host controllers are disabled and MUSB is in peripheral mode. The executable contains the repository name in the menu title. QEMU smoke-test output reached Info and reported Linux 6.18.55 ARMv7l; no USB host or SD data recovery test was simulated. The source configurations and uncompressed binary components were scanned for private paths, configured identities and common secret formats; none were detected.

## Compile on a Linux host

Use a clean Linux host or VM with GNU make, Git, GCC host tools, cross-compilers named above, Python 3, libfdt Python bindings, pyelftools, device-tree-compiler (dtc/fdtput), flex, bison, libssl development files, and the normal Linux kernel build dependencies (including bc). Do not build as root. The script does not use sudo or write to block devices.

Extract the corresponding source archives to three pristine directories. Install the two toolchains separately. Set the compiler prefixes to their actual locations; each prefix must end in a hyphen. The output directory must **not already exist**.

~~~sh
bash firmware/build.sh \
  /path/to/u-boot-2024.01 \
  /path/to/linux-6.18.55 \
  /path/to/busybox-1.37.0 \
  /path/to/arm-none-linux-gnueabihf- \
  /path/to/armv7l-linux-musleabihf- \
  ./out-recovery
~~~

The build script uses the system Python libfdt binding to avoid an incompatibility between the historical upstream U-Boot wrapper generator and recent SWIG. Set JOBS if required. The output is assembled into a raw 2 MiB NOR image in out-recovery/dist/spi-recovery.bin, with a matching SHA-256 file. pack.py refuses images whose kernel or DTB exceed their assigned read windows or whose format is inconsistent. The environment window is filled with 0xFF; no saved device settings are present.

## Flash from a running Armbian or Ubuntu system on the target

**Important: this is a full-chip replacement, not an ordinary operating system disk image.** A wrong target or interrupted erase/program operation can render SPI boot unavailable. Keep a known-good microSD that can boot the board independently, use stable power, and do not disconnect or reboot while writing. The full raw image resets the previous U-Boot environment; it does not overwrite the SD card.

1. Boot the supported board from a working Linux microSD. Ensure the kernel exposes the **whole** SPI NOR as a writable MTD character device using the board's Device Tree. If no MTD NOR appears, stop; do not guess an overlay or disable the running root device.
2. Install mtd-utils and coreutils if missing using your distribution's package manager. Work in a directory with room for a private full-flash backup and readback.
3. Download spi-recovery.bin and spi-recovery.bin.sha256 from the release. Verify the SHA-256 from the release.
4. Inspect the MTD inventory before choosing a target:

~~~sh
tr '\0' '\n' </proc/device-tree/compatible
cat /proc/mtd
~~~

The expected whole-device geometry is 0x00200000 bytes with erase size 0x00001000, type NOR, name spi0.0. The number can vary. The following example uses /dev/mtd0 **only when that is the verified device**.

5. Run the guarded script in its default verification-only mode. Nothing is written:

~~~sh
sudo bash firmware/flash.sh spi-recovery.bin spi-recovery.bin.sha256 /dev/mtd0
~~~

6. Only after the verification succeeds and a known-good external boot medium is available, repeat with --write. The script identifies the board, confirms the exact MTD name and geometry, refuses mounted MTD/UBI, checks the image digest, requires a microSD root source and an interactive typed confirmation, saves a private backup, programs the chip with flashcp and compares a full readback byte-for-byte.

~~~sh
sudo bash firmware/flash.sh spi-recovery.bin spi-recovery.bin.sha256 /dev/mtd0 --write
~~~

Never upload the resulting backup directory: an existing SPI environment may contain device settings or confidential data. In case of an error, keep the SD and full backup available; do not assume SPI is bootable.

7. After a successful readback, shut down normally. Remove the microSD only after shutdown, power on, and use the 3.3 V TTL UART at 115200 baud (not RS-232 voltage levels) to observe U-Boot. USB CDC ACM may also enumerate. The menu title is orange-pi-zero-spi-recovery. A valid SD bootloader can bypass this SPI menu, as explained in the article. The toolbox starts Linux entirely from SPI/DRAM; the external operating system remains separate.

### Recovery operation safety

The menu's information and read-only paths are the initial validation targets. Restore, format, edit and prepare operations modify a real SD card; work only with a disposable or independently backed-up card, and do not enter the root shell on an untrusted connection. The project is experimental recovery firmware, not a production-qualified recovery appliance.
