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

## How everything fits into 2 MiB

![Flash layout and DRAM reconstruction](assets/03-spi-memory-map.svg)

The persistent U-Boot environment sits in the middle of the available flash. Rather than moving it, the kernel is divided between two regions and reconstructed at consecutive addresses in DRAM. The Device Tree has its own read window.

| Component | v0.1.0 size | Capacity |
|---|---:|---:|
| SPL + U-Boot | 549,408 B | 589,824 B |
| Linux + initramfs | 1,191,680 B | 1,347,584 B |
| Device Tree | 30,371 B | 30,720 B |

## What broke along the way

- [When a USB console can hold the boot process](docs/technical-report.md#312-failure-propagation-and-binary-level-verification-of-the-acm-patch): the ACM startup loop has no timeout in the upstream implementation examined. A bounded wait makes an attached USB host optional.
- [When SPI boot works but SPI access fails](docs/technical-report.md#621-reconstructing-the-menu9-spi-failure-at-byte-level): U-Boot's SPI controller was disabled in its Device Tree. A failed probe was followed by an unconditional read. The correction enables SPI0 and stops the load sequence on failure.
- [When USB host and peripheral controllers share one PHY](docs/technical-report.md#6-usb-role-arbitration-the-central-integration-problem): the final experimental Linux configuration restricts MUSB to peripheral mode and disables EHCI0/OHCI0.

Each issue is documented with source locations, binary evidence or the relevant console traces. The original 2026.07 boot failure is treated separately from the defects that were isolated.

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
