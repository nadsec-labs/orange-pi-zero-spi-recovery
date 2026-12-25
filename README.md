# When the SD Card Fails: SPI-NOR Recovery on Allwinner Sunxi Boards

![Orange Pi Zero and PC2: common boot chain, different implementations](assets/07-sunxi-comparison.svg)

![Platform](https://img.shields.io/badge/Platform-Allwinner_sunxi-285b87)
![Architectures](https://img.shields.io/badge/Architectures-ARMv7--A_%7C_AArch64-285b87)
![SPI NOR](https://img.shields.io/badge/SPI_NOR-2_MiB-b7791f)
![Release](https://img.shields.io/badge/Zero_release-v0.1.0_experimental-b7791f)

A failed microSD card should not be the end of a single-board computer. Several Allwinner Sunxi boards can boot from SPI NOR, when the chip is fitted and the SoC and board support that boot path. A small recovery system in NOR can provide a way back into the device without relying on the card's operating system.

Two boards illustrate the practical difference between a shared boot architecture and a portable firmware image: the original Orange Pi Zero (H2+, Cortex-A7) and the Orange Pi PC2 (H5, Cortex-A53). Both tested boards have 2 MiB of NOR, but their instruction sets, bootloader components, flash layout and hardware defects differ. Their images are **not interchangeable**.

The following investigation documents the boot chain, flash budgeting, failures, corrective changes and physical observations. It separates the common design principles from the defects reproduced on either board. An appendix examines the H5 frequency and temperature regulation for sustained operation after recovery.

## Start here

- [Orange Pi Zero v0.1.0](https://github.com/nadsec-labs/orange-pi-zero-spi-recovery/releases/tag/v0.1.0): compiled SPI image, SHA-256 and source archives. **Zero H2+ only.**
- [Flash the Zero from Armbian or Ubuntu](firmware/README.md#flash-from-a-running-armbian-or-ubuntu-system-on-the-target): board identification, backup, explicit confirmation and readback verification.
- [Build the Zero firmware](firmware/README.md#compile-on-a-linux-host): U-Boot patches, kernel, BusyBox and image assembly.
- [Zero technical report](docs/technical-report.md): source-level and byte-level analysis.
- [PC2 case study](docs/pc2-case-study.md): ARM64 layout, card detection, DRAM and reboot qualification.
- [Appendix: H5 CPU and thermal policy](docs/thermal-appendix.md): OPP table, governors, configuration and observed temperature samples.

## 1. What can be reused across Sunxi boards?

The immutable BootROM first locates an acceptable loader on supported boot media. SPL brings up the memory controller and DRAM; U-Boot then applies its own boot policy. An AArch64 H5 build also incorporates TF-A BL31 for the Armv8-A firmware interface. A valid SD loader may take precedence over SPI; choosing a U-Boot menu entry is a later decision, not a way of changing BootROM priority.

| Layer | Reusable principle | Board-dependent implementation |
|---|---|---|
| BootROM / SPL | Verify the actual boot source and early UART output | Boot media support, pinmux, DRAM parameters and loader format |
| U-Boot | Independent local menu and bounded error handling | ARM32 vs ARM64, BL31, board defconfig, control FDT |
| SPI NOR | Identify JEDEC ID, geometry; budget and verify every range | Fitted chip, capacity, erase size, environment offsets |
| Kernel | RAM-resident recovery with an embedded initramfs | Architecture, compression, DTB, kernel driver selection |
| USB / UART | Keep a maintenance path independent of external storage | PHY ownership, connector wiring and serial gadget support |
| Sustained operation | Observe temperature and regulate workload/power when supported | OPP table, regulator, sensor, thermal cooling maps and cooling hardware |

The firmware must be rebuilt and qualified per target, even when two boards have an identical NOR capacity. Upstream [Sunxi U-Boot documentation](https://docs.u-boot.org/en/latest/board/allwinner/sunxi.html) describes common image formats and the additional BL31 requirement for H5-class boards.

## 2. A 2 MiB recovery system on the original Orange Pi Zero (H2+)

![Orange Pi Zero SPI recovery architecture](assets/project-overview.svg)

The Zero case builds U-Boot, a compressed Linux kernel and BusyBox into the fitted 2 MiB flash. UART and USB CDC ACM provide maintenance consoles; the regular OS stays on external storage.

### The hardware makes the rules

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

### How everything fits into 2 MiB

![Flash layout and DRAM reconstruction](assets/03-spi-memory-map.svg)

The persistent U-Boot environment sits in the middle of the available flash. Rather than moving it, the kernel is divided between two regions and reconstructed at consecutive addresses in DRAM. The Device Tree has its own read window.

| Component | v0.1.0 size | Capacity |
|---|---:|---:|
| SPL + U-Boot | 549,408 B | 589,824 B |
| Linux + initramfs | 1,191,680 B | 1,347,584 B |
| Device Tree | 30,371 B | 30,720 B |

#### The on-flash layout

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

### What broke along the way

#### 1. A USB console should not decide whether the board boots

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

#### 2. Booting from SPI does not guarantee that U-Boot can read SPI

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

#### 3. Two USB roles competing for the same PHY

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

### Linux in RAM, not on the card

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

### The physical boot evidence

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

### What has been tested

| Check | Result |
|---|---|
| Boot without a microSD | Observed on the original H2+ board with the experimental SPI image |
| Load the recovery kernel from SPI | Observed in the physical UART trace; all three reads completed |
| Branded v0.1.0 toolbox and Info menu | Tested in QEMU using direct Linux boot |
| Public firmware image | Rebuilt; sizes, image layout, SHA-256 and erased environment checked |
| USB console | Experimental UDC reached configured/high-speed; terminal data reliability remains to be qualified |

The downloadable v0.1.0 image has not yet been flashed to physical hardware. Use the original Orange Pi Zero H2+ with a fitted 2 MiB MX25L1606E only; it is not an image for the Zero 2, Zero 2W, Zero 3 or PC2.

## 3. Orange Pi PC2 (H5): the same approach on ARM64

The PC2 uses the same broad recovery design, with separate board configuration and Armv8-A boot components. The fitted NOR returned JEDEC C2 20 15 during the physical programming run. The PC2 package uses an ARM64 U-Boot image with TF-A BL31 2.10.0, LZMA-compressed Linux Image and `booti`; the Zero uses an ARM32 zImage and `bootz`.

![The different 2 MiB flash maps](assets/08-sunxi-flash-layout.svg)

| Region | Zero H2+ public v0.1.0 | PC2 H5 experimental package |
|---|---|---|
| SPL / U-Boot | 0x000000–0x090000 | 0x000000–0x0B0000 |
| Persistent environment | 0x0F0000–0x100000 (64 KiB) | 0x0B0000–0x0B8000 (32 KiB) |
| Kernel | Split at environment | 0x0B8000–0x1FA000 (contiguous) |
| DTB | 0x1E9000–0x1F0800 | 0x1FA000–0x200000 |
| Image components | 549,408 / 1,191,680 / 30,371 B | 708,465 / 1,292,145 / 23,773 B |

All boundaries are end-exclusive. On the final PC2 package the bootloader has 12,431 B spare, the compressed kernel 26,767 B and the FDT 803 B. The PC2 environment is preserved by the experimental zone-programming design. The Zero's public full-chip image instead starts with an erased environment.

### A board-specific SD detection failure

The tested PC2 had unreliable PF6 card detection. The correction removes the card-detection GPIO from the relevant MMC0 Device Tree nodes and enables the polled-card mechanism:

~~~dts
&mmc0 {
    /delete-property/ cd-gpios;
    broken-cd;
};
~~~

The equivalent boot-time Linux FDT fixup changes the node `/soc/mmc@1c0f000` after kernel updates. The corrected SPI loader could then boot the external SD system. This is a fault observed on the particular PC2, not a reason to remove card-detect GPIOs from all Sunxi boards.

### Separating a boot failure from loss of network access

A first investigation associated post-reboot loss of SSH with DRAM operation at 672 MHz. Further testing showed an intermittent RTL8723BU USB Wi-Fi resume problem: reinitializing the driver restored operation. The initial freeze was therefore not established as a DRAM failure.

The final SPL retained the Armbian reference DRAM setting of 504 MHz. This concerns the memory clock, not CPU frequency. Five successive software reboots succeeded, and the final memory test completed without observed errors at a sampled maximum of 77°C. The RAM exhaustion observed earlier was reproduced on SD boot and at 480 MHz CPU, using an oversized incompressible allocation on a board with about 970 MiB usable RAM. Those observations prevented a false attribution to SPI, DRAM or thermal throttling.

The [detailed PC2 case study](docs/pc2-case-study.md) contains the measured capacities, card-detect fixup, reboot and memory-test boundaries. The experimental PC2 recovery toolbox itself has not completed physical runtime qualification; no PC2 firmware is offered for download here.

## 4. General mechanisms versus observed board-specific faults

| Finding | Evidence scope | Transferable lesson |
|---|---|---|
| Original U-Boot 2026.07 crash | Zero: version markers recovered, fault PC unavailable | Preserve boot traces before attributing a regression |
| ACM startup wait | Upstream U-Boot code; patched and disassembled on Zero | Host-independent boot requires bounded console initialization |
| SPI0 disabled / ENODEV / aborted read | Zero menu9, corrected menu10 | BootROM access does not prove U-Boot driver-model access; gate dependent operations on success |
| MUSB/EHCI/OHCI share PHY0 | Zero DTB/config experiment | Check controller and PHY ownership against each board's topology |
| Bootloader and kernel fit in 2 MiB | Both fitted boards, different layouts | Calculate actual packed sizes and margins; never transplant offsets |
| PF6 card detection | Tested PC2 unit | Compare electrical symptom and DT description; avoid universal GPIO workarounds |
| RTL8723BU warm-reboot issue | PC2 with external Wi-Fi adapter | Confirm UART/console state before treating network silence as a crash |
| DRAM clock and memory saturation | PC2 | Separate memory controller timing, allocator pressure and CPU clock |
| CPU temperature / DVFS | PC2 running full Armbian Linux | Qualify governor, OPP and thermal trip settings per SoC and board |

## Appendix A. Protecting sustained operation: H5 thermal and CPU frequency regulation

The recovery path addresses storage failure. A restored device intended for continuous operation also needs an operating point that its cooling and power delivery can sustain.

On the PC2, the Linux CPUFreq policy changed from `ondemand` (480–1368 MHz) to `conservative` (480–1008 MHz). The five passive thermal trip points were lowered by 10°C, from 75–95°C to 65–85°C; the existing 105°C critical trip was left untouched. The thermal policy remained `step_wise`.

![Four-core load temperature samples: before and after the PC2 policy](assets/09-pc2-thermal.svg)

| Parameter | Before | After |
|---|---:|---:|
| Maximum requested CPU clock | 1368 MHz | 1008 MHz |
| Highest allowed OPP nominal voltage | 1.40 V | 1.20 V |
| First passive thermal trip | 75°C | 65°C |
| Short-load maximum sampled temperature | 88°C | 80°C |

The CPU frequency cap is 26.3% lower. In a first-order switching-power model, proportional to V²f at equal activity, the upper OPP change reduces the modeled dynamic component by about 46%. It is not a measurement of total SoC power, workload energy, junction degradation or lifetime. The short temperature runs differ in duration and are not a controlled endurance test.

The [appendix](docs/thermal-appendix.md) records the exact settings, OPPs, sysfs interfaces, timing, configuration persistence and raw numeric samples. These settings apply to the PC2's full Armbian runtime. The minimal Zero recovery kernel has neither CPUFreq nor the Linux thermal framework enabled; its brief maintenance use does not establish a thermal policy for sustained deployment. Do not copy the PC2 voltage or trip settings to another SoC.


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
