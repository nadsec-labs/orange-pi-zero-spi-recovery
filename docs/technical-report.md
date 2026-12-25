# A Self-Contained Linux Recovery System in the Orange Pi Zero SPI NOR

> Scope: this report covers the original Orange Pi Zero H2+. For the comparative Sunxi study, see the [main article](../README.md), [Orange Pi PC2 case](pc2-case-study.md) and [H5 thermal appendix](thermal-appendix.md).

**NadSec Labs | Embedded Linux**

Technical research article | December 2026

![SPI NOR recovery architecture overview](../assets/project-overview.svg)

[**Download firmware (v0.1.0)**](https://github.com/nadsec-labs/orange-pi-zero-spi-recovery/releases/tag/v0.1.0) | [Firmware sources and build](../firmware/README.md) | [Flash procedure](../firmware/README.md#flash-from-a-running-armbian-or-ubuntu-system-on-the-target) | [Experimental results](#8-quantitative-results)

## Abstract

A conventional Orange Pi Zero installation couples the bootloader, kernel and user filesystem to removable microSD storage. A failed or corrupted card can therefore remove both the operating system and the means of diagnosing it. This work investigates the use of the board's existing 16-Mbit SPI NOR as an independent boot and maintenance substrate. The implementation combines a modified U-Boot 2024.01, an ARMv7 Linux kernel with an embedded BusyBox initramfs, and two serial-console paths. The complete recovery design must fit within 2,097,152 bytes while retaining a 64-KiB persistent U-Boot environment.

A split-image layout solves the physical discontinuity introduced by the environment region: two SPI reads reconstruct a contiguous zImage in DRAM, followed by a separate Device Tree load. The final observed configuration uses a 549,424-byte SPL/U-Boot image, a 1,189,984-byte kernel and a 30,371-byte Device Tree. The latter occupies 98.86% of its assigned read window. Analysis of successive configurations reveals a second engineering constraint: the USB peripheral controller and two host controllers consume the same physical USB PHY. The final iteration combines a peripheral-only MUSB kernel configuration with disabled EHCI0/OHCI0 Device Tree nodes; the UART trace records the UDC reaching the configured state at high speed. The programming records, binary reconstruction and configuration differences establish feasibility on the investigated board. They do not establish end-to-end reliability of USB terminal input or all maintenance functions.

**Keywords:** Allwinner H2+, ARMv7-A, SPL, SPI NOR, U-Boot, Linux initramfs, Device Tree, USB OTG, MUSB, CDC ACM, embedded recovery.

## 1. Research problem and design requirements

The fitted 2-MiB NOR is too small for a general-purpose Linux distribution. It can instead hold a recovery environment independent of the external system disk.

The target architecture separates three activities:

- **Bootstrap:** initialize the SoC and provide a controllable boot policy without requiring a valid operating-system card.
- **Maintenance:** execute a minimal Linux environment entirely in RAM, with access to removable block devices.
- **Normal operation:** delegate the full operating system to external media, without consuming the recovery flash for packages or user data.

The design requirements are: preserve an existing persistent environment, fit every binary within its assigned window, retain UART diagnostics during the transition from bootloader to Linux, and support the board's USB topology without assuming independent physical resources for each controller.

The objective is to extend the useful life of existing low-cost SBC hardware by making failures of removable media recoverable. The underlying sunxi SPI boot mechanism already exists upstream [1, 2]; the contribution investigated here is the board-specific integration, memory layout, boot policy, diagnosis of USB initialization and experimental observation of the recovery chain.

## 2. Board architecture and hardware constraints

### 2.1 Target identification

The first-generation Xunlong Orange Pi Zero is described upstream by the Allwinner H2+ board Device Tree, which includes shared sun8i/H3 SoC definitions [3, 4]. The observed boot banner identifies the sun8i family as "Allwinner H3 (SUN8I 1680)". That family identification is not sufficient to contradict the H2+ board description.

| Resource | Board-specific observation or upstream description | Design consequence |
|---|---|---|
| CPU | Quad Cortex-A7, ARMv7-A, sun8i family | ARM32 SPL, U-Boot and zImage; not AArch64 |
| DRAM | 512 MiB detected in the test board | Recovery kernel and filesystem can execute in external RAM |
| SPI NOR | Macronix MX25L1606E, 16 Mbit | 2 MiB non-removable boot/recovery storage |
| SPI controller | SPI0, physical register base 0x01c68000, CS0 | Controller must be enabled in the stage using it |
| MMC0 | Four-bit SD bus, PF6 card detection in reference DT | Main removable OS and maintenance target |
| MMC1 | SDIO XR819 in board description | Wi-Fi is separate from removable MMC0 |
| Ethernet | Integrated EMAC and internal MII PHY in reference DT | Possible application-layer extension, not part of the final minimal kernel |
| UART0 | 115200 baud, 8N1 console configuration | Independent diagnostic path, including USB failures |
| USB0 | MUSB, EHCI0 and OHCI0 reference PHY index 0 | Host/device role conflict requires explicit ownership |
| USB1 | EHCI1 and OHCI1 reference PHY index 1 | Separate host path remains enabled |
| Status LEDs | Green PL10 and red PA17, active high in reference DT | Early-stage boot observability without video |

The NOR component is optional in the upstream board description. A successful experiment on a fitted 2-MiB specimen cannot be generalized to an unfitted board or another Orange Pi model. The observed NOR identification is consequently a material prerequisite, not simply a software setting.

### 2.2 Board reference photograph

![NanoPi NEO (left) and original Orange Pi Zero H2+ (right)](../assets/board-reference.jpg)

*Orange Pi Zero H2+ on the right, with the NanoPi NEO on the left for scale. Reference photograph, not the experimental specimen. Photo: [Kaspars Dambis, 2017](https://commons.wikimedia.org/wiki/File:NanoPi_NEO_vs_Orange_Pi_Zero.jpg), [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/), unmodified.*

### 2.3 Functional architecture

![Functional block diagram of the Allwinner H2+ and peripheral connections](../assets/01-board-architecture.svg)

*Figure 1. Functional interconnection derived from the reference DTS and inspected DTB files. This is not a PCB schematic or an electrical measurement.*

Board-specific configuration also determines power and timing. The reference U-Boot defconfig assigns a DRAM clock parameter of 624 MHz [2]; the Linux board DTS describes CPU-regulator states of 1.1 V and 1.3 V controlled by PL6 [3]. These are configuration properties, not measurements from an oscilloscope or a clock counter. The project reuses the established board initialization rather than redesigning DDR timing, voltage regulation or pin multiplexing.

The distinction between fixed PCB routing and programmable peripheral ownership is essential. A Device Tree cannot change which controller is electrically connected to a PHY; it can tell Linux which controller is available and how its driver should use that connection.

## 3. Boot architecture and firmware implementation

### 3.1 BootROM, SPL and U-Boot have distinct responsibilities

The immutable BootROM locates a supported boot image. On this sunxi architecture, suitable SD media can take precedence over SPI NOR [1]. The SPL runs before the normal U-Boot execution environment: its job includes board-specific low-level initialization and the transition to external DRAM. The full bootloader then applies the software boot policy.

![BootROM selection and U-Boot boot policy flow](../assets/02-boot-chain.svg)

*Figure 2. Media selection precedes the custom boot menu. Setting U-Boot boot_targets cannot change the BootROM's earlier decision.*

The original SD installation demonstrated that a valid external loader can bypass the SPI menu. The test SD's loader region was subsequently removed from the boot-selection path in a controlled maintenance experiment, with a backup retained. This is not equivalent to changing the board's BootROM.

The observed first-generation SPI image reached U-Boot without microSD and exposed a USB serial console (0525:A4A7), in the no-SD test record.

### 3.1.1 Recovery from the 2026.07 boot failure

The board initially contained an Armbian-derived U-Boot 2026.07 image. A boot failure was reported for that configuration. The existing 2-MiB NOR image was preserved and examined before selecting a replacement.

Static inspection found U-Boot 2026.07 and SPL version strings in the original image, but no usbacm string. The stored console configuration referenced UART and USB keyboard input. ACM use in the original image was therefore not established.

The recovery baseline was built from U-Boot v2024.01 (upstream commit 866ca972d6c3cabeaf6dbac431e8e08bb30b3c8e), using the ARM32 Orange Pi Zero defconfig. The initial corrected SPL/U-Boot binary measured 544,280 bytes, was embedded at the beginning of a 1-MiB SPI image, and was independently checked against that image byte-for-byte; the remaining 504,296 bytes were erased-state padding (0xFF).

The USB console introduces a separate boot-blocking condition. Both [v2024.01](https://github.com/u-boot/u-boot/blob/v2024.01/drivers/usb/gadget/f_acm.c) and [v2026.07](https://github.com/u-boot/u-boot/blob/v2026.07/drivers/usb/gadget/f_acm.c) contain an ACM startup loop that waits for the host connection without a time limit. The older revision also lacks explicit UDC acquisition in that routine. The first recovery patch (zero-acm-patches.diff) therefore obtains the gadget controller before registering the ACM function, and adds a 5,000-ms limit inside the connection loop. UART remains available through console multiplexing. Section 3.4 presents the implementation.

| Configuration | Evidence |
|---|---|
| Original 2026.07-based SPI firmware | Version signatures recovered; boot failure reported |
| Patched 2024.01, first ACM image | U-Boot prompt reached without a microSD card; USB serial identified |
| Patched 2024.01, menu10 | UART records show SPL loading from SPI, 512 MiB DRAM and the full U-Boot prompt |

The patched image restored the observed boot path. Because both the baseline release and the console initialization changed, the experiment does not isolate the cause of the original 2026.07 failure.

### 3.1.2 Failure propagation and binary-level verification of the ACM patch

The original 2026.07 SPI backup contains the following independently located markers:

| Flash offset | Bytes or decoded field | Interpretation |
|---|---|---|
| 0x000004 | 65 47 4F 4E 2E 42 54 30 | eGON.BT0 SPL signature |
| 0x003FE6 | U-Boot SPL 2026.07 | SPL version marker |
| 0x008020 | U-Boot 2026.07 | U-Boot version marker |
| 0x057A4D, 0x0F178E | stdin=serial,usbkbd | Console configuration strings |

These markers identify the firmware generation and the stored console configuration. They do not identify a faulting instruction. No crash program counter, exception register dump or failing SPL trace was recovered for the original 2026.07 image. The binary also does not contain the usbacm device name, so it would be incorrect to claim that the original image necessarily entered the ACM wait loop.

The demonstrable defect addressed in the replacement firmware is a separate startup dependency. The relevant function is acm_stdio_start() in drivers/usb/gadget/f_acm.c. In the baseline [v2024.01 source](https://github.com/u-boot/u-boot/blob/v2024.01/drivers/usb/gadget/f_acm.c), ACM serial registration is followed by a connection loop with no elapsed-time exit. In the [v2026.07 source](https://github.com/u-boot/u-boot/blob/v2026.07/drivers/usb/gadget/f_acm.c), explicit UDC acquisition has been added upstream, but the unbounded connection loop remains.

The replacement patch adds UDC acquisition and a deadline to the v2024.01 implementation. Source locations below refer to the inspected patched tree:

| Source location | Operation | Consequence |
|---|---|---|
| f_acm.c:637–639 | uclass_get_device(UCLASS_USB_GADGET_GENERIC, 0, &console_udc) | Probe the controller before function registration; return on acquisition error |
| f_acm.c:640–647 | Register the serial ACM function and establish its private instance | Return if the function setup fails |
| f_acm.c:649–652 | Record get_timer(0); leave connection loop at elapsed time >= 5000 ms | Remove indefinite dependence on host enumeration |
| f_acm.c:521–529 | Service gadget interrupts and read connected | Allow the UDC state to progress during the wait |
| f_acm.c:370–381 | acm_set_alt(): start the data interface and set connected = true | Satisfy the connection condition when the data interface is configured |

The connection flag is a Boolean field, not a byte stored at a fixed flash address. In the inspected 32-bit ARM build, the compiler accesses it at offset 0x1C (28 bytes) from struct f_acm. Its zero state means the data interface has not reached the connection condition; a nonzero state permits the startup path to return.

**Disassembly of the physically tested menu10 firmware.** The preserved ELF and menu10 combined boot image have matching corresponding build artifacts. The combined image SHA-256 is 8134dcd72b846d8dcb404b07d57f9e0f6b8bbd2e8174af57ef7d8da0181bc5b7. Its legacy U-Boot header begins at SPI offset 0x8000, with magic bytes 27 05 19 56; the executable payload begins at 0x8040. The ELF is linked at 0x4A000000. For the inspected text section, the file offset is 0x8040 + (link address - 0x4A000000). These are link-time virtual addresses, not measured post-relocation program counters.

| ELF link address | SPI image offset | Exact little-endian bytes | Decoded Thumb instruction |
|---|---|---|---|
| 0x4A029658 | 0x031698 | 80 20 | movs r0, #128 (configured UDC uclass ID) |
| 0x4A02965C | 0x03169C | F5 F7 83 FC | bl uclass_get_device |
| 0x4A02967E | 0x0316BE | 41 F2 87 37 | movw r7, #4999 |
| 0x4A02968E | 0x0316CE | 33 7F | ldrb r3, [r6, #28] |
| 0x4A029690 | 0x0316D0 | 00 2B | cmp r3, #0 |
| 0x4A029692 | 0x0316D2 | DD D1 | bne (connection established) |
| 0x4A02969A | 0x0316DA | B8 42 | cmp r0, r7 |
| 0x4A02969C | 0x0316DC | D8 D8 | bhi (elapsed time > 4999) |
| 0x4A0296A8 | 0x0316E8 | EC E7 | b (repeat connection loop) |

All listed bytes were checked against both the combined menu10 image and its padded U-region artifact. In the first corrected 544,280-byte image, the same 41 F2 87 37 instruction sequence is present at offset 0x030DB6; the four bytes also match the 1-MiB SPI image. The different offsets illustrate why byte addresses cannot be transferred blindly between firmware revisions.

The source threshold is 5000 decimal (0x1388). The compiler represents the equivalent unsigned comparison as elapsed time > 4999 (0x1387). Thus the immediate is encoded inside a 32-bit Thumb instruction rather than as an independent byte to overwrite.

**Causal chain in the old ACM implementation:**

~~~text
main_loop()
  -> run_preboot_environment_command()
  -> console environment assignment
  -> iomux_doenv() -> console_assign() -> console_setfile()
  -> console_start() -> acm_stdio_start()
  -> acm_connected() -> UDC interrupt servicing
  -> connected remains 0 if no host configures the data interface
  -> connection loop repeats
  -> preboot cannot finish
  -> bootdelay_process() / autoboot_command() cannot be reached
~~~

With the patch, controller acquisition is checked before registration and the wait exits either when the connected flag becomes nonzero or when the elapsed timer reaches five seconds. The loop retains cancellation and scheduling. This is a per-start deadline, not a measured upper bound for the complete boot duration. It protects the normal boot policy from an absent host without requiring the USB connector to be permanently attached.

The original 2026.07 crash and the ACM defect must remain distinct: the latter is verified in source and the patched binary, while the initial failure has not been localized to that function.

### 3.2 U-Boot environment migration

The menu10 patch to board/sunxi/board.c introduces a version-gated initialization step. The relevant code is not an unconditional reset of the persistent boot policy:

~~~c
/* Selected lines from the local menu10 patch. */
if (strcmp(env_get("bios_version") ?
           env_get("bios_version") : "", "7")) {
    env_set("bios_version", "7");
    env_set("boot_targets", "mmc0 usb0");
    env_set("mainmenu", "setenv bootmenu_default 0; bootmenu -1");
    env_set("menu", "run mainmenu");
    /* Install the remaining menu definitions and default boot command. */
}
~~~

The gate migrates an absent or older environment schema to version 7 in RAM. The two priority entries in the actual patch update boot_targets and explicitly call saveenv. Provided the environment is successfully saved and reloaded, the schema gate should not overwrite it on every boot. This is an important distinction between an initialized default, a persisted preference and a verified cold-boot result.

The default boot command makes a separate decision based on the result of mmc dev 0: a detected MMC device selects automatic boot as the default after an eight-second menu delay, while the other branch keeps the menu open. Automatic boot invokes the distribution boot logic; boot-from-SD and boot-from-USB entries invoke their corresponding U-Boot target commands directly. An MMC command succeeding is not proof that the card holds a bootable operating system.

The boot menu is an application of an existing U-Boot facility [9], not a new BIOS implementation. The custom menu adds useful control over the board's particular recovery architecture.

### 3.3 Early LED instrumentation

The SPL patch adds a small GPIO status facility conditional on SPL_GPIO and SUNXI_GPIO. The red status LED is PA17, corresponding to GPIO 17 in the sunxi numbering used by the patch. The implementation performs six alternating GPIO states separated by 100,000 microseconds, then leaves the LED in its active state.

~~~c
/* Selected lines from the local SPL patch. */
gpio_request(led, "gpio_led");
for (i = 0; i < 6; i++) {
    gpio_direction_output(led, (i & 1) ? !on : on);
    udelay(100000);
}
gpio_direction_output(led, on);
~~~

The nominal added delay is 600 ms, excluding GPIO and initialization overhead. No instrumented boot-duration measurement was made. This mechanism provides a visible indication that SPL execution has reached the added code, even when a host terminal is not yet attached. It does not independently confirm DRAM integrity, successful U-Boot relocation or recovery Linux execution.

### 3.4 USB CDC ACM inside U-Boot

The local changes to drivers/usb/gadget/f_acm.c acquire the USB gadget controller explicitly before registering the serial function. They also replace an unbounded host-connection wait with a timer check.

~~~c
/* Selected lines from the local menu10 f_acm.c patch. */
ret = uclass_get_device(UCLASS_USB_GADGET_GENERIC, 0,
                        &console_udc);
if (ret)
    return ret;
ret = g_dnl_register("usb_serial_acm");
if (ret)
    return ret;

/* Within the subsequent connection loop: */
connect_start = get_timer(0);
while (!acm_connected(dev)) {
    if (get_timer(connect_start) >= 5000)
        break;
    /* Existing cancellation and USB servicing logic follows. */
}
~~~

The purpose is to allow a host to enumerate the function without indefinitely preventing standalone boot when a host is absent. The 5,000-ms limit is a source-level constant, not an observed timeout distribution. The connection-loop change and earlier UDC acquisition do not by themselves prove error recovery for every USB host.

The command menu has a second USB-specific difficulty: ANSI escape sequences arrive as several characters rather than atomic keystrokes. A terminal may also send cursor-position responses. The common/menu.c diff adds a bounded escape-sequence wait using 10-ms polling iterations, a distinction between an isolated Escape and an unwanted escape fragment, and bounded redraws for terminals attaching after the first screen. The nominal extra escape wait is about 200 ms; idle redraw is intended at roughly three-second intervals up to 40 redraw events. These are coded timing targets. Terminal compatibility and responsiveness remain distinct tests.

## 4. SPI NOR geometry and executable layout

### 4.1 NOR is not a byte-addressable disk

The Macronix component was reported by U-Boot as follows:

~~~text
SF: Detected mx25l1606e with page size 256 Bytes,
    erase size 4 KiB, total 2 MiB
~~~

The manufacturer specifies a 16-Mbit serial NOR device [5]. At the physical level, erase restores cells to the erased state, and page programming changes eligible bits without an arbitrary byte rewrite. Page and sector boundaries are therefore architectural constraints, not just file-format details.

The chip contains 512 erase sectors of 4,096 bytes. A 64-KiB environment at 0x0F0000 occupies 16 sectors. Its reservation creates a discontinuity between the bootloader and the last megabyte of flash.

### 4.2 Physical map and alignment

The following table uses half-open address ranges [start, end), so each interval's length is exactly end minus start.

| Region | Start | End (exclusive) | Bytes | Erase sectors |
|---|---|---|---:|---:|
| U: SPL and U-Boot | 0x000000 | 0x090000 | 589,824 | 144 |
| T: first portion of zImage | 0x090000 | 0x0F0000 | 393,216 | 96 |
| ENV: persistent boot environment | 0x0F0000 | 0x100000 | 65,536 | 16 |
| B: remainder of zImage, DTB, padding | 0x100000 | 0x200000 | 1,048,576 | 256 |
| Total | 0x000000 | 0x200000 | 2,097,152 | 512 |

Within region B, the subdivisions are **read windows**, not independently erasable partitions:

| Window | Start | End (exclusive) | Bytes |
|---|---|---|---:|
| zImage continuation | 0x100000 | 0x1E9000 | 954,368 |
| DTB | 0x1E9000 | 0x1F0800 | 30,720 |
| Remaining B-region capacity | 0x1F0800 | 0x200000 | 63,488 |

In particular, 0x1F0800 is not 4-KiB aligned. Treating the DTB and trailing area as separately erasable partitions would be incorrect. The observed programming operation used the entire aligned B region, while the U-Boot environment remained outside both T and B.

![SPI memory map and contiguous DRAM read windows](../assets/03-spi-memory-map.svg)

*Figure 3. The discontinuity is physical only. U-Boot reconstructs the kernel as a single DRAM buffer.*

### 4.3 Load algorithm and boot contract

The actual toolbox environment entry in the menu10 patch uses a short-circuited sequence:

~~~text
sf probe 0
sf read 0x42000000 0x90000 0x60000
sf read 0x42060000 0x100000 0xe9000
sf read 0x49000000 0x1e9000 0x7800
setenv bootargs console=ttyS0,115200 rdinit=/init loglevel=3
bootz 0x42000000 - 0x49000000
~~~

These are the existing read-only load operations, displayed separately for analysis; the implemented environment chains them with && and falls back to the menu if the boot path returns. No SPI-write command is needed to launch the recovery system.

The second DRAM destination is derived, not arbitrary:

~~~text
kernel_base         = 0x42000000
first_chunk_length  = 0x00060000
second_destination  = kernel_base + first_chunk_length
                    = 0x42060000

maximum_kernel_span = 0x60000 + 0xE9000
                    = 0x149000
                    = 1,347,584 bytes
~~~

The DTB is separately placed at 0x49000000. The Linux boot command's middle dash indicates the absence of a separately loaded initrd [10]. This is correct for the design because the root filesystem is compiled into the kernel. The local binary reconstruction check verified that concatenating the two zImage intervals and truncating to the measured image length reproduces the saved kernel byte-for-byte. The archived DTB also matches the bytes extracted from region B.

The ARM zImage magic at header offset 0x24 is 0x016F2818. For menu13, the boot record reports a range from 0x000000 to 0x122860, equivalent to 1,189,984 bytes. The kernel's actual end is below its assigned read-window end. The DTB is independently constrained by its own window, not by the number of free bytes elsewhere in SPI.

## 5. Building a RAM-resident Linux toolbox

### 5.1 Kernel configuration is part of the architecture

A typical distribution kernel plus filesystem would exceed the available NOR capacity. The archived menu13 kernel configuration uses XZ kernel compression and a compiled-in initramfs, while excluding modules and networking. This design shifts the key maintenance functions into a small, directly executable kernel image, eliminating the need to locate or mount an external root partition.

Selected **actual** menu13 configuration values are shown below. CONFIG_INITRAMFS_SOURCE points to the build-specific archive manifest.

~~~kconfig
CONFIG_ARM=y
CONFIG_ARCH_SUNXI=y
CONFIG_CPU_V7=y
CONFIG_KERNEL_XZ=y
CONFIG_BLK_DEV_INITRD=y
CONFIG_INITRAMFS_COMPRESSION_NONE=y
# CONFIG_MODULES is not set
# CONFIG_NET is not set
# CONFIG_MTD is not set

CONFIG_BINFMT_ELF=y
CONFIG_BINFMT_SCRIPT=y
CONFIG_DEVTMPFS=y
CONFIG_SERIAL_8250=y
CONFIG_SERIAL_8250_CONSOLE=y

CONFIG_SCSI=y
CONFIG_BLK_DEV_SD=y
CONFIG_MMC=y
CONFIG_MMC_BLOCK=y
CONFIG_MMC_SUNXI=y
CONFIG_USB_STORAGE=y
CONFIG_EXT4_FS=y
CONFIG_VFAT_FS=y

CONFIG_USB_MUSB_HDRC=y
CONFIG_USB_MUSB_SUNXI=y
CONFIG_USB_MUSB_GADGET=y
CONFIG_USB_GADGET=y
CONFIG_USB_LIBCOMPOSITE=y
CONFIG_USB_F_ACM=y
CONFIG_USB_U_SERIAL=y
CONFIG_USB_G_SERIAL=y
~~~

The absence of modules means that a required driver must be built in, rather than loaded after Linux boots. Excluding CONFIG_NET prevents this toolbox kernel from acting as a network installer; a facility in U-Boot or an external Linux system is not the same capability. Excluding CONFIG_MTD and disabling the Linux SPI0 node also means the toolbox is not a native NOR flash-management environment in its present configuration. U-Boot performs the SPI reads before Linux starts.

CONFIG_INITRAMFS_COMPRESSION_NONE refers to the internal initramfs archive; it does not mean the final kernel is uncompressed. The outer ARM zImage uses XZ compression. An archive packed into the kernel is unpacked into rootfs during early boot, allowing Linux to execute /init without mounting an external root device [11].

### 5.2 Userspace, init and controlling terminals

The standalone BusyBox artifact is 349,916 bytes. Its ELF header identifies 32-bit little-endian ARM (e_machine = 40, ET_DYN); its program headers lack PT_INTERP. These observations describe the archived executable and are consistent with a standalone executable that does not request an external dynamic loader. The separate binary's size is not a measurement of its contribution to the compressed menu13 zImage.

The final archived /init starts the three kernel-provided virtual filesystems:

~~~sh
#!/bin/sh
/bin/busybox mount -t proc proc /proc
/bin/busybox mount -t sysfs sys /sys
/bin/busybox mount -t devtmpfs dev /dev
export PATH=/bin:/sbin:/usr/bin:/usr/sbin TERM=vt100
~~~

Each has a distinct role: proc exposes kernel and block-device information, sysfs exposes the device model and USB controller state, and devtmpfs makes device nodes available. There is no dependency on the SD card for the init program or menu.

The two console paths are created differently. UART is the boot-time console specified by console=ttyS0,115200. The secondary loop waits for /dev/ttyGS0 before opening the USB gadget serial terminal. The local menu13 init uses BusyBox setsid -c to establish a new session and controlling terminal, rather than simply redirecting a shell's standard descriptors. The UART path also enters the menu in its own session.

![Recovery Linux init process and serial terminals](../assets/04-linux-runtime.svg)

*Figure 4. Runtime structure derived from the menu13 init script.*

The maintenance menu uses sysfs block-device information to identify removable media, distinguish MMC devices from USB storage, and derive capacity from the block-layer sector count.

~~~sh
# Representative read-only functions from the archived toolbox menu.
size_mib() {
    echo $(( $(cat /sys/block/$1/size 2>/dev/null || echo 0) / 2048 ))
}
model() {
    cat /sys/block/$1/device/name /sys/block/$1/device/model \
        2>/dev/null | head -1
}
~~~

Linux's block-size attribute expresses capacity in units of 512 bytes, so 2,048 units correspond to one MiB. The integer division reports whole MiB, not exact byte capacity. The menu inventory uses device names, model labels and kernel partition information rather than a hard-coded display of a nominal SD-card size.

### 5.3 Maintenance semantics and concurrency

The script implements disk information, compressed backup, image restore, boot-configuration repair, preparation and sequential read testing. The design includes media identification, a capacity check before restoring and a requirement to retype the targeted device name. Its restore logic calculates a SHA-256 digest of the decoded image and compares it with a digest of a same-length readback; the backup path calculates a digest of the archive.

There is also a shared-operation lock, implemented by an atomic directory-creation test. This prevents two normal menu invocations from entering the wrapped operations simultaneously when the lock is present. It is not a complete concurrency or transaction mechanism: an interrupted operation may leave the lock behind, terminal shell access is independent of the wrapper, and a digest match does not establish that the restored operating system is bootable.

These are properties of the inspected script; the recorded hardware run of menu11 confirms disk information and shell access, not execution of every write-oriented operation. The toolbox should be qualified against disposable test media before claiming full recovery functionality. No raw device backup or write-oriented script is distributed with this article.

## 6. USB role arbitration: the central integration problem

### 6.1 Two independent failure layers

USB CDC ACM in U-Boot and Linux are separate implementations. A functional terminal before boot does not imply a functional terminal after boot, because the kernel enumerates its own platform devices, probes its own UDC and binds its own gadget functions.

An earlier complete Armbian installation had an additional, distinct software issue: g_serial returned -2 (ENOENT). The bench diagnosis found a modprobe blacklist affecting both g_serial and usb_f_acm. Linux's legacy serial gadget requests an ACM function instance; the gadget-function infrastructure can request a corresponding module when the function is unavailable [6, 7]. The reported correction was followed by /dev/ttyGS0 and the configured UDC state. Windows identified the serial gadget as 0525:A4A7. The earlier overlay change alone had not resolved this module-loading failure.

That diagnosis must not be mechanically applied to the recovery Linux. In the final toolbox, CONFIG_MODULES is disabled and the required ACM function is built into the kernel. Its failure layer instead involves controller probing, role selection and the physical PHY consumer topology.

### 6.2 The bootloader and Linux Device Trees serve different stages

During early recovery development, U-Boot menu9 failed to access the SPI controller and produced an "Invalid bus 0" error followed by a data abort. The recovered U-Boot-specific Device Tree fragment enables SPI0:

~~~dts
&spi0 {
    status = "okay";
};
~~~

This illustrates a stage-dependent distinction: BootROM can read an SPL from SPI and U-Boot can still fail to instantiate a usable SPI bus later. The U-Boot control FDT and the FDT handed to Linux describe different stages of the system, so enabling SPI in one does not automatically enable it in the other.

The menu10 log records successful sf probe and reads at all three expected offsets. Binary examination of toolbox DTBs 11–13 finds Linux SPI0 disabled in each case. This is consistent with the final Linux kernel's MTD exclusion. Linux does not need to access SPI because the bootloader has already loaded it into DRAM.

### 6.2.1 Reconstructing the menu9 SPI failure at byte level

A second boot failure is localized much more precisely than the initial 2026.07 incident. The menu9 console record reports an invalid SPI bus (-19), followed by an attempted read and a data abort. The recovered patch history shows two independent hazards: a disabled Device Tree node and an unconditional command sequence.

Direct extraction of the compiled U-Boot FDT from both preserved binary images yields:

| Build | FDT start in image | Status value, absolute flash offset | Value length | Raw bytes (including NUL) |
|---|---|---|---:|---|
| menu9 | 0x07EAA0 | 0x0812EC | 9 | 64 69 73 61 62 6C 65 64 00 |
| menu10 | 0x07EAA8 | 0x0812F4 | 5 | 6F 6B 61 79 00 |

The property is /soc/spi@1c68000/status in each blob. Both have the same relative FDT data offset, 0x284C. The decoded strings change from disabled to okay. The FDT is structurally rebuilt: the string length, alignment and offsets change. This is not a one-byte substitution.

The board-specific correction appears in sun8i-h2-plus-orangepi-zero-u-boot.dtsi at lines 4–5:

~~~dts
&spi0 {
    status = "okay";
};
~~~

The second change is in board/sunxi/board.c:872 of the menu10 source tree, in the toolbox command definition. The relevant separator bytes in the compiled string are independently located at offset 0x059AE1:

| Build | Command prefix | Separator bytes |
|---|---|---|
| menu9 | sf probe 0; sf read ... | 3B 20 (semicolon, space) |
| menu10 | sf probe 0 && sf read ... | 20 26 26 20 (space, two ampersands, space) |

The old semicolon sequence runs the following read command even if probing fails. The new logical AND sequence requires successful probe and read operations before the next stage executes.

**Failure chain in the inspected U-Boot 2024.01 source:**

1. Device Tree marks SPI0 disabled. The driver-model bus lookup cannot find an available SPI0 device.
2. drivers/spi/spi-uclass.c:337–341 calls uclass_get_device_by_seq() and returns a negative status. The observed -19 maps to ENODEV.
3. drivers/mtd/spi/sf-uclass.c:81–85 returns the error without assigning the output device pointer.
4. The v2024.01 command implementation in cmd/sf.c:136–139 calls spi_flash_probe_bus_cs() but does not check its returned status before accessing the output pointer. This is a source-level error-handling defect; a failed probe may leave an invalid device reference.
5. The old menu9 command sequence also proceeds to sf read regardless of probe status. The controller failure is therefore propagated into the flash-access path instead of stopping the recovery attempt.
6. The console records a data abort and processor reset. The exact faulting instruction and pointer value were not recovered. cmd/sf.c:597–600 normally rejects a null flash pointer, so a simple null-pointer dereference cannot be asserted solely from the observed exception.

The menu10 correction enables SPI0 in the bootloader control FDT and enforces success-dependent command execution. It does not modify the upstream spi_flash_probe_bus_cs() error-handling code. In subsequent physical runs, the NOR part is identified and all three reads complete successfully before bootz starts Linux.

The distinction is architectural: BootROM and SPL can load U-Boot from SPI using their own startup mechanisms while the full bootloader's driver-model SPI bus is unavailable. Successful initial boot therefore does not imply that SPI can be accessed by later commands.

References: [U-Boot v2024.01 SPI bus lookup](https://github.com/u-boot/u-boot/blob/v2024.01/drivers/spi/spi-uclass.c), [SPI flash class](https://github.com/u-boot/u-boot/blob/v2024.01/drivers/mtd/spi/sf-uclass.c), [sf command implementation](https://github.com/u-boot/u-boot/blob/v2024.01/cmd/sf.c).

### 6.3 Kernel and Device Tree changes between menu12 and menu13

Two concrete differences, not one, were found in the artifacts:

**Kernel configuration delta** (excluding the change in build-directory path):

~~~diff
-# CONFIG_USB_MUSB_GADGET is not set
-CONFIG_USB_MUSB_DUAL_ROLE=y
+CONFIG_USB_MUSB_GADGET=y
+# CONFIG_USB_MUSB_DUAL_ROLE is not set
~~~

The MUSB driver role configuration in upstream Kconfig distinguishes host, peripheral and dual-role builds [12]. This local change restricts the configured MUSB implementation to the peripheral role.

**Compiled FDT comparison**:

| Node address | Driver function | PHY reference | menu11 | menu12 | menu13 |
|---|---|---|---|---|---|
| 0x01c19000 | MUSB | provider 0x0e, index 0 | okay | okay | okay |
| 0x01c1a000 | EHCI0 | provider 0x0e, index 0 | okay | okay | disabled |
| 0x01c1a400 | OHCI0 | provider 0x0e, index 0 | okay | okay | disabled |
| 0x01c1b000 | EHCI1 | provider 0x0e, index 1 | okay | okay | okay |
| 0x01c1b400 | OHCI1 | provider 0x0e, index 1 | okay | okay | okay |
| 0x01c68000 | SPI0 | n/a | disabled | disabled | disabled |

The MUSB node's dr_mode remains peripheral throughout the three DTBs. The selected USB nodes are shown by hardware register address to avoid ambiguity introduced by node names or aliases. The provider phandle is a DTB-local identifier, not a stable hardware number.

The equivalent change can be expressed in board-level DTS form as follows (an illustrative reconstruction of the compiled property delta, not a claim that this exact text was the source patch):

~~~dts
&usb_otg {
    dr_mode = "peripheral";
    status = "okay";
};

&ehci0 {
    status = "disabled";
};

&ohci0 {
    status = "disabled";
};
~~~

![USB PHY0 ownership in menu12 and menu13](../assets/05-usb-phy-ownership.svg)

*Figure 5. Controller-to-PHY resource ownership; the underlying PCB is unchanged.*

The menu12 and menu13 init files are identical by content comparison. Therefore, the observed behavior change is not attributable to a new userspace reconnect script between these two versions. The actual change is a combination of kernel mode selection and Device Tree controller enablement. With both changed in the same experiment, the individual causal effect of either cannot be extracted from the data.

### 6.4 Instrumentation of controller state and USB re-enumeration

The identical menu12/menu13 init scripts record the first UDC found in /sys/class/udc and read its state and current speed. A background loop polls every second for up to 600 iterations, reporting state changes to UART. The USB terminal startup also requests a disconnect/reconnect through soft_connect with a one-second interval before starting the menu on ttyGS0.

The purpose is to provide the host with a fresh USB enumeration after the transition between bootloader and Linux, while keeping the diagnostic log on UART. A successful kernel gadget registration proves that a gadget function has been bound; a configured UDC provides additional evidence that the host configured the device. Neither establishes terminal data integrity. A USB device can be correctly configured yet mishandle or lose application-level characters.

The two observed logs expose the distinction directly.

**menu12:**

~~~text
[udc] musb-hdrc.1.auto: not attached, UNKNOWN
UDC core: g_serial: couldn't find an available UDC
usb_phy_generic usb_phy_generic.0.auto: dummy supplies not allowed for exclusive requests (id=vbus)
g_serial gadget.0: Gadget Serial v2.4
g_serial gadget.0: g_serial ready
phy phy-1c19400.phy.0: Changing dr_mode to 1
[udc] not attached, UNKNOWN
~~~

**menu13:**

~~~text
[udc] musb-hdrc.1.auto: not attached, high-speed
UDC core: g_serial: couldn't find an available UDC
usb_phy_generic usb_phy_generic.0.auto: dummy supplies not allowed for exclusive requests (id=vbus)
g_serial gadget.0: Gadget Serial v2.4
g_serial gadget.0: g_serial ready
[udc] not attached, UNKNOWN
...
[udc] not attached, high-speed
[udc] configured, high-speed
~~~

The warnings precede successful gadget registration in both traces and persist in menu13. The meaningful difference is not that all warnings disappeared, but the eventual transition to configured/high-speed and the absence of the reported dr_mode change in the excerpt. Because the kernel also changed, it would be premature to attribute success entirely to disabling two host nodes.

## 7. Experimental method

The investigation combines physical observations from 23–24 December and read-only analysis of source patches, Kconfig files, DTBs, saved binaries and UART records on 25 December.

| ID | Test | Observable | Evidence type |
|---|---|---|---|
| E1 | Identify board and flash | DRAM banner, JEDEC part and geometry | Physical console records |
| E2 | Remove dependency on SD bootstrap | U-Boot reached with no SD | No-SD test record |
| E3 | Load recovery Linux from SPI | Three offset/length reads; bootz; menu | UART logs |
| E4 | Verify programmed T and B images | Identical file, transfer and readback CRC32 | Flashing log plus local verification |
| E5 | Inspect USB behavior across builds | UDC state, driver logs, menu displayed | UART logs and configuration diff |
| E6 | Verify binary structure independently | zImage header, split-image reconstruction, DTB extraction, SHA-256 | Static analysis |
| E7 | Exercise read-only maintenance menu | Info and shell reached on menu11 | UART log |

The exact number of cold boots is not known, nor are the supply voltage under load, actual SPI clock, RAM utilization after decompression, or boot duration measured. Results are therefore presented as feasibility observations, not reliability or performance statistics.

## 8. Quantitative results

### 8.1 Binary footprint

| Component and revision | Measured size | Assigned maximum | Utilization | Remaining |
|---|---:|---:|---:|---:|
| SPL + U-Boot menu10 | 549,424 B | 589,824 B | 93.15% | 40,400 B |
| zImage menu13 | 1,189,984 B | 1,347,584 B | 88.30% | 157,600 B |
| DTB menu13 | 30,371 B | 30,720 B | 98.86% | 349 B |

![Measured flash-window utilization](../assets/06-capacity.svg)

*Figure 6. Utilization calculated from the measured artifact lengths and independently assigned read capacities.*

The DTB is the immediate capacity bottleneck, not the kernel. A relatively small Device Tree change can exceed the current 30-KiB read window even though another flash region has spare bytes. This is a coupled firmware layout: changes in image size or layout require verification of loading offsets and capacities, not merely a successful compile.

| Revision | zImage size (B) | Delta vs previous | UART menu | USB state recorded |
|---|---:|---:|---|---|
| menu11 | 1,195,024 | n/a | Yes; Info and shell reached | No completed enumeration demonstrated |
| menu12 | 1,195,800 | +776 | Yes | not attached, UNKNOWN |
| menu13 | 1,189,984 | -5,816 | Yes | configured, high-speed |

The menu13 image is 5,816 bytes smaller than menu12. The configuration change explains one plausible source of size reduction, but without an identical toolchain and reproducible component-level size comparison there is no basis to assign that entire difference to one symbol.

### 8.2 Actual medium-to-memory boot trace

Selected lines from the menu13 UART log:

~~~text
=> run toolbox
SF: Detected mx25l1606e with page size 256 Bytes, erase size 4 KiB, total 2 MiB
SF: 393216 bytes @ 0x90000 Read: OK
SF: 954368 bytes @ 0x100000 Read: OK
SF: 30720 bytes @ 0x1e9000 Read: OK
Kernel image @ 0x42000000 [ 0x000000 - 0x122860 ]
## Flattened Device Tree blob at 49000000
Working FDT set to 49000000
Loading Device Tree to 49ff5000, end 49fff6a2 ... OK
Working FDT set to 49ff5000
Starting kernel ...
~~~

The trace confirms the split-image loading algorithm and the subsequent relocation of the FDT in DRAM. The original bootloader read address and the final handoff address need not be identical. The successful kernel transition is independently corroborated by the menu and UDC diagnostics appearing afterward.

### 8.3 Integrity and readback

| SPI region | Length | Local CRC32 | Transfer CRC32 | SPI readback CRC32 |
|---|---:|---|---|---|
| T | 393,216 B | e772e4b9 | e772e4b9 | e772e4b9 |
| B | 1,048,576 B | 893c9842 | 893c9842 | 893c9842 |

The recorded CRCs agree with independent recalculation from the archived local files. CRC32 detects many accidental corruptions but is not collision-resistant authentication. SHA-256 has been checked against the six archived artifact digests listed in Appendix A; those digests identify the acquired files and support reproducibility, not a signed boot chain.

The combination of record-level CRC equality and byte-for-byte reconstruction tests addresses two different failure modes: corruption in transport and incorrect assembly at an otherwise valid offset.

## 9. Discussion and qualification

### 9.1 What the evidence establishes

The hardware can execute U-Boot without a microSD loader and start a small RAM-resident Linux environment from the fitted SPI NOR. The persistent environment remains outside the programmed toolbox regions. A finite, explicitly budgeted memory map reconstructs the kernel without requiring a contiguous flash slot. UART preserves a diagnostic channel when USB changes ownership. The final examined USB configuration progresses beyond the earlier incomplete UDC attachment state.

The recovery kernel has no network stack or module loader. Its scope is local storage maintenance rather than general-purpose Linux operation.

### 9.2 Separating the USB variables

For a stronger causal experiment, the two observed software changes should be treated as independent variables:

| Test case | Kernel role | PHY0 host controllers | Purpose |
|---|---|---|---|
| A | Dual-role | Enabled | Reference configuration |
| B | Dual-role | Disabled | Isolate the Device Tree factor |
| C | Peripheral-only | Enabled | Isolate the Kconfig factor |
| D | Peripheral-only | Disabled | Combined configuration |

A and D correspond to the observed configuration classes, but B and C have not been tested. The same board, host, cable, power supply, initramfs contents and toolchain must be used. The observation should include the UART UDC state, host enumeration, repeatable terminal input and output, disconnect/reconnect handling and independent USB1 storage detection. Repeated cold boots would permit reporting success counts instead of implying a statistically established result from single traces.

### 9.3 Reliability of recovery and persistence

A separate qualification series should assess booting with the SD absent, with a deliberately selected non-bootable test SD, and with an external bootable system. Persistent priority must be verified by comparing environment values before and after a complete power cycle. A backup/restore test requires a sacrificial medium with a known initial digest, comparison of the decoded and restored bytes, and subsequent boot verification. A separate read-only media test establishes whether I/O is reliable before any restore operation.

The single 2-MiB flash cannot contain two equivalent full recovery slots at these sizes. The architecture therefore does not provide complete A/B rollback within NOR. The original board backups and an independent external boot path remain important recovery options. A valid checksum is not proof of authenticity, rollback protection or fault tolerance under interrupted programming.

## 10. Conclusion

The Orange Pi Zero's existing 2-MiB SPI NOR can serve as an independent bootstrap and maintenance substrate, even though its capacity is far below that of a conventional Linux installation. This work applies existing Allwinner boot support to a specific integration problem: preserving a persistent environment while fitting a compressed kernel, initramfs and Device Tree into a constrained and discontinuous flash layout.

The technical result is supported by actual SPI geometry, archived source changes, kernel configuration comparison, compiled Device Tree differences, binary size and integrity measurements, and UART traces. USB role arbitration is a particularly useful finding: a working peripheral interface requires agreement between the kernel's configured controller role and the Device Tree's declaration of competing physical PHY consumers.

The design provides a compact route to maintenance for an existing board without changing its PCB. Its broader value is the method: treat the boot stages, peripheral dependencies, flash alignment, binary layout and observable outcomes as separate engineering contracts. These contracts make it possible to extend the useful life of the hardware without increasing PCB complexity.

## References

1. U-Boot Project, [Allwinner SoC based boards](https://docs.u-boot.org/en/v2023.10/board/allwinner/sunxi.html), v2023.10.
2. U-Boot Project, [orangepi_zero_defconfig](https://github.com/u-boot/u-boot/blob/v2024.01/configs/orangepi_zero_defconfig), v2024.01.
3. Linux Kernel, [Orange Pi Zero board Device Tree](https://github.com/torvalds/linux/blob/v6.12/arch/arm/boot/dts/allwinner/sun8i-h2-plus-orangepi-zero.dts), v6.12.
4. Linux Kernel, [sun8i-h3 SoC Device Tree](https://github.com/torvalds/linux/blob/v6.12/arch/arm/boot/dts/allwinner/sun8i-h3.dtsi), v6.12.
5. Macronix, [MX25L1606E, 3 V, 16 Mbit, datasheet v1.9](https://www.macronix.com/Lists/Datasheet/Attachments/8689/MX25L1606E%2C%203V%2C%2016Mb%2C%20v1.9.pdf).
6. Linux Kernel, [Gadget Serial Driver](https://docs.kernel.org/usb/gadget_serial.html); [legacy serial gadget implementation](https://github.com/torvalds/linux/blob/v6.12/drivers/usb/gadget/legacy/serial.c), v6.12.
7. Linux Kernel, [Gadget function-instance resolution](https://github.com/torvalds/linux/blob/v6.12/drivers/usb/gadget/functions.c), v6.12.
8. Armbian, [Issue #8871: Orange Pi Zero LTS gadget/peripheral port behavior](https://github.com/armbian/build/issues/8871), related discussion; not evidence from the investigated specimen.
9. U-Boot Project, [sf command](https://docs.u-boot.org/en/v2025.01/usage/cmd/sf.html) and [bootmenu command](https://docs.u-boot.org/en/v2024.07/usage/cmd/bootmenu.html).
10. U-Boot Project, [bootz command](https://docs.u-boot.org/en/v2024.01/usage/cmd/bootz.html), v2024.01.
11. Linux Kernel, [Ramfs, rootfs and initramfs](https://docs.kernel.org/filesystems/ramfs-rootfs-initramfs.html).
12. Linux Kernel, [MUSB Kconfig](https://github.com/torvalds/linux/blob/v6.12/drivers/usb/musb/Kconfig), v6.12.

The upstream versions establish the architecture and API behavior; they are not claimed to be the exact source revision of every local binary. The observed U-Boot banner is 2024.01-dirty; the earlier toolbox menu11 reports Linux 6.18.55 ARMv7. Source excerpts are from the implementation patches and scripts unless explicitly identified as reconstructed. U-Boot excerpts retain their original upstream licensing; the reference photograph has its own CC BY 2.0 attribution above.

## Appendix A. Experimental artifact integrity manifest

| Artifact | Size (bytes) | Verified SHA-256 |
|---|---:|---|
| spi-zero-acm-1MiB.bin | 1,048,576 | 6d0835f7673c5fbf93a9f7c9b5691e0e6d0e5e0079012f67c02b58da1a9662c4 |
| spi-menu10-U-0x000000-0x090000.bin | 589,824 | 537c74fb927c251faa78bb9ce62163b967827687e6807a9056d95803d4e65f8d |
| spi-menu13-T-0x090000-0x0F0000.bin | 393,216 | 25234e183b91fc20d88b0265a156ba2df20a24dc96e10cfe9fd87dbf3370560f |
| spi-menu13-B-0x100000-0x200000.bin | 1,048,576 | 8f9a0360d3364b5cc9fbe2d7d600b1600edc95e41b547805f535e97607dbcdc2 |
| zImage-toolbox-menu13 | 1,189,984 | 9a55001ca9f301c45166b23d43d4d9970afa4c35e3e0935a47581936c9617979 |
| zero-menu13.dtb | 30,371 | 995af150870b212a5ad42a8a7441005ecc407dffa545b7c04bedaa4d2c2c5b4a |

The physical evidence includes uart10-toolbox11-20261223.log, uart10-toolbox12-20261224.log, uart10-flash13-20261224.log and uart10-toolbox13-20261224.log. The configuration evidence includes zero-acm-led-menu10-patches.diff, the U-Boot-specific board DTS fragment, the menu12/menu13 kernel.config snapshots and their respective init files.

Distribution of modified firmware or kernel binaries requires the corresponding source versions, local patches, build configuration, applicable notices and license obligations to be addressed. This article is a description of the experimental implementation and does not include raw flash backups or unredacted device logs.
