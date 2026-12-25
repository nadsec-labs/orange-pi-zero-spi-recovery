# Orange Pi Zero: A Rescue System in 2 MiB

![Orange Pi Zero SPI recovery architecture](assets/project-overview.svg)

![SoC](https://img.shields.io/badge/SoC-Allwinner_H2%2B-285b87)
![Architecture](https://img.shields.io/badge/Architecture-ARMv7--A-285b87)
![SPI NOR](https://img.shields.io/badge/SPI_NOR-2_MiB-b7791f)
![Linux](https://img.shields.io/badge/Linux-6.18.55-146f68)
![Release](https://img.shields.io/badge/Release-v0.1.0_experimental-b7791f)

A failed microSD card should not be the end of an Orange Pi Zero. If the board has its optional SPI NOR fitted, it already has a second place to boot from. The problem is that there are only 2 MiB available.

This project builds a small Linux recovery system into that space. U-Boot provides the boot menu; a compressed kernel and BusyBox run from RAM. The regular operating system stays on external storage, while UART and USB CDC ACM provide maintenance consoles.

## Start here

- [Download v0.1.0](https://github.com/nadsec-labs/orange-pi-zero-spi-recovery/releases/tag/v0.1.0) — compiled SPI image, SHA-256, and source archives.
- [Flash from Armbian or Ubuntu](firmware/README.md#flash-from-a-running-armbian-or-ubuntu-system-on-the-target) — board identification, backup, explicit confirmation and readback verification.
- [Build from source](firmware/README.md#compile-on-a-linux-host) — the U-Boot patches, kernel configuration, BusyBox and image assembly.
- [Read the full technical report](docs/technical-report.md) — the hardware, code, failures and measured results.

## The hardware makes the rules

![Original board reference](assets/board-reference.jpg)

*Orange Pi Zero H2+ (right), next to NanoPi NEO for scale. Reference photo, not the tested board: [Kaspars Dambis, 2017](https://commons.wikimedia.org/wiki/File:NanoPi_NEO_vs_Orange_Pi_Zero.jpg), [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/).*

![Board architecture and peripherals](assets/01-board-architecture.svg)

| Resource | Detail | Why it matters |
|---|---|---|
| SoC | Allwinner H2+, ARM Cortex-A7 | ARM32 SPL and Linux zImage |
| DRAM | 512 MiB detected on the tested board | Runs the recovery system entirely in RAM |
| NOR | Macronix MX25L1606E, 2 MiB | 256-byte pages, 4 KiB erase sectors |
| SPI0 | 0x01C68000, CS0 | Required by U-Boot to load the toolbox |
| MMC0 | Four-bit SD bus; PF6 card detection in reference DT | Main external system |
| UART0 | 115200 baud | Independent boot and recovery diagnostics |
| USB0 | MUSB, EHCI0 and OHCI0 share PHY0 | Controller ownership must be resolved |
| USB1 | EHCI1/OHCI1 share PHY1 | Separate host storage path |
| GPIO PA17 | Active-high red LED | Early SPL indicator |

The board reference is the upstream H2+ Orange Pi Zero DTS, not a generic H3 or H6 configuration. The NOR is optional. Verify the fitted chip and geometry before attempting any firmware update.

![BootROM and U-Boot boot chain](assets/02-boot-chain.svg)

The BootROM selects a valid loader before U-Boot can apply its own boot policy. A valid SD bootloader can therefore bypass the SPI menu. The SPL configures DRAM, U-Boot reads the recovery kernel and Device Tree from NOR, and Linux runs without a root filesystem on the SD card.

## How everything fits into 2 MiB

![Flash layout and DRAM reconstruction](assets/03-spi-memory-map.svg)

The persistent U-Boot environment sits in the middle of the available flash. Rather than moving it, the kernel is divided between two regions and reconstructed at consecutive addresses in DRAM. The Device Tree has its own read window.

| Component | v0.1.0 size | Capacity |
|---|---:|---:|
| SPL + U-Boot | 549,408 B | 589,824 B |
| Linux + initramfs | 1,191,680 B | 1,347,584 B |
| Device Tree | 30,371 B | 30,720 B |

### The on-flash layout

| Start | End (exclusive) | Bytes | Contents |
|---|---|---:|---|
| 0x000000 | 0x090000 | 589,824 | SPL + U-Boot |
| 0x090000 | 0x0F0000 | 393,216 | First kernel region T |
| 0x0F0000 | 0x100000 | 65,536 | Persistent environment |
| 0x100000 | 0x1E9000 | 954,368 | Kernel continuation |
| 0x1E9000 | 0x1F0800 | 30,720 | DTB read window |
| 0x1F0800 | 0x200000 | 63,488 | Remaining B-region capacity |

The DTB read window is not an independently erasable partition: its end is not aligned to the 4 KiB erase geometry. The complete B region is one aligned 1 MiB programming unit.

The U-Boot toolbox entry loads the three read ranges as follows (read-only operations, not a flashing procedure):

~~~sh
sf probe 0 &&
sf read 0x42000000 0x90000 0x60000 &&
sf read 0x42060000 0x100000 0xe9000 &&
sf read 0x49000000 0x1e9000 0x7800 &&
setenv bootargs console=ttyS0,115200 rdinit=/init loglevel=3 &&
bootz 0x42000000 - 0x49000000
~~~

The second destination is exactly 0x42000000 + 0x60000. This makes the two disconnected flash ranges contiguous in RAM. The combined kernel window is 0x149000 bytes (1,347,584 B). The dash in bootz indicates that the initramfs is embedded in the kernel rather than loaded as a separate image.

The [packer](firmware/pack.py) checks the ARM zImage magic 0x016F2818, FDT magic 0xD00DFEED, size limits and reconstruction before generating the public image. Its 64 KiB persistent environment window contains only 0xFF.

## What broke along the way

### 1. A USB console should not decide whether the board boots

The initial 2026.07-based firmware was replaced by a patched U-Boot 2024.01. The original SPI backup contained the 2026.07 version markers but no usbacm string. The crash instruction was not recovered, so that incident cannot be attributed to the ACM loop.

The separate ACM defect is visible in the upstream [v2024.01](https://github.com/u-boot/u-boot/blob/v2024.01/drivers/usb/gadget/f_acm.c) and [v2026.07](https://github.com/u-boot/u-boot/blob/v2026.07/drivers/usb/gadget/f_acm.c) code: enabling a serial gadget can wait indefinitely for host configuration.

The patch to drivers/usb/gadget/f_acm.c explicitly acquires the UDC and bounds the wait. Selected lines from the patched startup routine:

~~~c
ret = uclass_get_device(UCLASS_USB_GADGET_GENERIC, 0,
                        &console_udc);
if (ret)
    return ret;
ret = g_dnl_register("usb_serial_acm");
if (ret)
    return ret;

/* After the function instance is available: */
connect_start = get_timer(0);
while (!acm_connected(dev)) {
    if (get_timer(connect_start) >= 5000)
        break;
    if (ctrlc())
        return -ECANCELED;
    schedule();
}
~~~

Without a host, connected stays zero. The unbounded call chain reaches acm_stdio_start() through console assignment during U-Boot preboot. If that loop never returns, bootdelay_process() and autoboot_command() cannot run. With the patch, interrupt servicing continues but the connection wait has an elapsed-time exit.

The following instructions were independently disassembled from the original **menu10** ELF and matched to its SPI image:

| Link address | NOR offset | Little-endian bytes | Thumb instruction |
|---|---|---|---|
| 0x4A02965C | 0x03169C | F5 F7 83 FC | bl uclass_get_device |
| 0x4A02967E | 0x0316BE | 41 F2 87 37 | movw r7, #4999 |
| 0x4A02968E | 0x0316CE | 33 7F | ldrb r3, [r6, #28] |
| 0x4A02969A | 0x0316DA | B8 42 | cmp r0, r7 |
| 0x4A02969C | 0x0316DC | D8 D8 | bhi (elapsed > 4999) |
| 0x4A0296A8 | 0x0316E8 | EC E7 | b (repeat loop) |

The compiler turns the source comparison >= 5000 (0x1388) into an equivalent unsigned comparison > 4999 (0x1387). The connection flag sits at offset 0x1C in the inspected ARM32 struct; it is not a fixed flash byte. The addresses are link-time values for menu10, not offsets guaranteed to remain the same in v0.1.0.

[Full source-line analysis, original firmware markers, and call sequence](docs/technical-report.md#312-failure-propagation-and-binary-level-verification-of-the-acm-patch).

### 2. Booting from SPI does not guarantee that U-Boot can read SPI

The menu9 build reached the boot menu, but the Toolbox entry reported an invalid SPI bus (-19, ENODEV), followed by an attempted read, a data abort and reset.

The recovered source exposes two problems. SPI0 is disabled in U-Boot's control FDT. Its driver-model lookup fails. Separately, the v2024.01 sf probe path does not check the return status of spi_flash_probe_bus_cs() before consuming the output device pointer. The original semicolon-delimited menu command also runs the read even when the probe fails.

The board-specific Device Tree correction:

~~~dts
&spi0 {
    status = "okay";
};
~~~

The exact compiled FDT and command differences:

| Field | menu9 | menu10 |
|---|---|---|
| FDT /soc/spi@1c68000/status | disabled | okay |
| NOR offset of status data | 0x0812EC | 0x0812F4 |
| Status bytes including NUL | 64 69 73 61 62 6C 65 64 00 | 6F 6B 61 79 00 |
| Command separator at 0x059AE1 | 3B 20 (; followed by space) | 20 26 26 20 (space, &&, space) |

The causal chain is:

~~~text
SPI0 disabled in U-Boot FDT
    -> SPI bus lookup fails (-ENODEV)
    -> flash probe cannot establish a valid device
    -> old command sequence still attempts a read
    -> observed data abort and reset
~~~

The new FDT enables the controller, and the menu uses && so failed steps prevent later reads. The exact faulting program counter and pointer were not recovered; the source-level error-handling defect is established, but the exception is not claimed to be a proven null dereference.

[Full FDT extraction, source locations and error propagation](docs/technical-report.md#621-reconstructing-the-menu9-spi-failure-at-byte-level).

### 3. Two USB roles competing for the same PHY

![USB PHY ownership before and after the correction](assets/05-usb-phy-ownership.svg)

A serial gadget working in U-Boot does not ensure that Linux can claim the same peripheral. The inspected Linux DTBs and configurations show a shared PHY0 between MUSB, EHCI0 and OHCI0.

| Controller | Register base | menu12 | menu13 |
|---|---|---|---|
| MUSB | 0x01C19000 | okay, dual-role kernel | okay, peripheral-only kernel |
| EHCI0 | 0x01C1A000 | okay | disabled |
| OHCI0 | 0x01C1A400 | okay | disabled |
| EHCI1 | 0x01C1B000 | okay | okay |
| OHCI1 | 0x01C1B400 | okay | okay |

~~~diff
-# CONFIG_USB_MUSB_GADGET is not set
-CONFIG_USB_MUSB_DUAL_ROLE=y
+CONFIG_USB_MUSB_GADGET=y
+# CONFIG_USB_MUSB_DUAL_ROLE is not set
~~~

The two revisions used identical init scripts. Both the Kconfig role and the DTB host-controller status changed, so the separate contribution of either factor is not established by this experiment. In menu13 the UART log reaches:

~~~text
[udc] not attached, high-speed
[udc] configured, high-speed
~~~

This confirms progression to the configured UDC state, not bidirectional terminal reliability.

[USB driver, PHY and userspace investigation](docs/technical-report.md#6-usb-role-arbitration-the-central-integration-problem).

## Linux in RAM, not on the card

![Recovery Linux runtime](assets/04-linux-runtime.svg)

The kernel uses a built-in BusyBox initramfs and outer XZ compression. No module loader, network stack or MTD subsystem is included in this recovery configuration. U-Boot has already finished the SPI reads before Linux starts.

~~~kconfig
CONFIG_KERNEL_XZ=y
CONFIG_BLK_DEV_INITRD=y
# CONFIG_MODULES is not set
# CONFIG_NET is not set
# CONFIG_MTD is not set
CONFIG_DEVTMPFS=y
CONFIG_SERIAL_8250_CONSOLE=y
CONFIG_USB_STORAGE=y
CONFIG_MMC_SUNXI=y
CONFIG_EXT4_FS=y
CONFIG_VFAT_FS=y
CONFIG_USB_MUSB_GADGET=y
CONFIG_USB_F_ACM=y
CONFIG_USB_G_SERIAL=y
~~~

The init script mounts proc, sysfs and devtmpfs, reports UDC state changes on UART and starts a second controlling-terminal session when /dev/ttyGS0 is available. The [toolbox menu](firmware/rootfs/menu) provides disk inventory, compressed backup, restore, boot-configuration repair, SD preparation, a sequential read test and a local shell. Write-oriented operations require separate qualification on sacrificial storage.

## The physical boot evidence

The original menu13 run shows the actual load offsets and kernel transition:

~~~text
SF: Detected mx25l1606e with page size 256 Bytes, erase size 4 KiB, total 2 MiB
SF: 393216 bytes @ 0x90000 Read: OK
SF: 954368 bytes @ 0x100000 Read: OK
SF: 30720 bytes @ 0x1e9000 Read: OK
Kernel image @ 0x42000000 [ 0x000000 - 0x122860 ]
Starting kernel ...
~~~

| Experimental region | File / transfer / SPI-readback CRC32 |
|---|---|
| T, 393,216 B | e772e4b9 |
| B, 1,048,576 B | 893c9842 |

The three CRC values matched for each region. SHA-256 checks and binary reconstruction establish artifact consistency; neither CRC nor an unsigned hash constitutes secure boot.

![Experimental memory capacity](assets/06-capacity.svg)

The capacity chart refers to experimental menu10/menu13; the compiled public v0.1.0 image has its own sizes and SHA-256, listed above and in the [build evidence](firmware/README.md#public-build-evidence-v010).

## What has been tested

| Check | Result |
|---|---|
| Boot without a microSD | Observed on the original H2+ board with the experimental SPI image |
| Load the recovery kernel from SPI | Observed in the physical UART trace; all three reads completed |
| Branded v0.1.0 toolbox and Info menu | Tested in QEMU using direct Linux boot |
| Public firmware image | Rebuilt; sizes, image layout, SHA-256 and erased environment checked |
| USB console | Experimental UDC reached configured/high-speed; terminal data reliability remains to be qualified |

The downloadable v0.1.0 image has not yet been flashed to physical hardware. Use the original Orange Pi Zero H2+ with a fitted 2 MiB MX25L1606E only; it is not an image for the Zero 2, Zero 2W, Zero 3 or PC2.

## The code and the paper

| Topic | Where to read |
|---|---|
| Hardware and boot chain | [Board, SoC and peripheral topology](docs/technical-report.md#2-board-architecture-and-hardware-constraints) |
| Bootloader and binary analysis | [BootROM, SPL and U-Boot](docs/technical-report.md#3-boot-architecture-and-firmware-implementation) · [Patches](firmware/patches/) |
| Recovery Linux | [Kernel and BusyBox](docs/technical-report.md#5-building-a-ram-resident-linux-toolbox) · [Source scripts](firmware/rootfs/) |
| Measurements | [Relations between image sizes and flash capacities](docs/technical-report.md#8-quantitative-results) |
| Rebuilding and programming | [Build and flash instructions](firmware/README.md) |

Keep a known-good microSD available. The [flash guide](firmware/README.md#flash-from-a-running-armbian-or-ubuntu-system-on-the-target) starts with verification only; a full SPI replacement resets the existing environment.

## Sources and licenses

The [technical report and references](docs/technical-report.md#references) link to upstream U-Boot, Linux and the NOR datasheet. The corresponding source archives accompany the release, and [license notices](firmware/licenses/) are included. No raw device dumps or private operational logs are distributed.
