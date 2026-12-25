# Orange Pi PC2: bringing SPI recovery to Allwinner H5

This case documents a distinct H5 implementation of the recovery architecture presented for the H2+ Zero. The fitted flash, board-level boot tests and runtime observations belong to the tested PC2; they are not results for the Zero.

## 1. Boot architecture and memory budget

The H5 Cortex-A53 uses AArch64. Unlike the H2+ ARM32 build, the PC2 integrated U-Boot image includes TF-A BL31 v2.10.0. The toolbox stores a compressed ARM64 Image (LZMA, lc=2, lp=2, pb=2; uncompressed 3,956,744 B), with its initramfs embedded. It uses booti rather than bootz. The 2 MiB limit required removing nonessential U-Boot features (BOOTFLOW, ELF, XIMG and UNZIP); the project retained IMPORTENV and REGEX for the boot environment. The reduced toolbox kernel omits ext4 support, unlike the Zero configuration.

![Flash geometry comparison](../assets/08-sunxi-flash-layout.svg)

The final experimental PC2 package records:

| Region | Offset | Capacity (bytes) | Used (bytes) | Spare (bytes) |
|---|---:|---:|---:|---:|
| SPL + U-Boot | 0x000000 | 720,896 | 708,465 | 12,431 |
| Environment | 0x0B0000 | 32,768 | preserved | n/a |
| Toolbox Image.lzma | 0x0B8000 | 1,318,912 | 1,292,145 | 26,767 |
| Toolbox DTB | 0x1FA000 | 24,576 | 23,773 | 803 |

The programmed NOR identified as JEDEC C2 20 15. The PC2 prototype preserves its environment sector range rather than using the Zero's full-chip replacement. The final package's bootloader zone was written and read back. The layout and component capacities are package evidence; the standalone PC2 toolbox boot still requires physical runtime validation.

## 2. Card-detect failure: electrical state versus Device Tree

The tested PC2's PF6 card-detection path was unreliable. A card could contain a valid operating system while the loader did not recognize its presence. The correction removes the GPIO-based detector from the MMC0 node, then sets the standard broken-cd property to enable polling.

The source-level change is represented by:

~~~dts
&mmc0 {
    /delete-property/ cd-gpios;
    broken-cd;
};
~~~

The runtime FDT fixup in the full OS boot pipeline applies the equivalent modification after updates:

~~~sh
fdt rm /soc/mmc@1c0f000 cd-gpios
fdt set /soc/mmc@1c0f000 broken-cd
~~~

Both the U-Boot control FDT and Linux FDT need coherent treatment; these are separate data structures. The tested board subsequently reached its SD-based OS through the SPI loader. This is a per-board fault and must not be assumed for other PC2 units or for all Allwinner boards.

## 3. Boot source and the limits of an SD-based test

A valid loader on the SD card can cause the BootROM to select the card before NOR. In the PC2 experiment the eGON signature at SD offset 8196 (the 8 KiB loader start plus four bytes) was temporarily neutralized to force selection of the SPI path without erasing the card's operating system. The later SPI U-Boot could still access the card.

That is a targeted experiment, not a general flashing instruction: the BootROM may support additional loader locations, and altering SD headers without an exact backup risks losing the normal boot path. UART output and SPI loader identification are stronger evidence than observing a successful OS login alone.

## 4. Distinguishing three independent fault classes

| Symptom | Evidence | Interpretation |
|---|---|---|
| No SSH after software reboot | RTL8723BU scan returned no networks; reinitializing rtl8xxxu restored access in about two seconds | USB Wi-Fi resume/firmware state; not proof of CPU or DRAM lockup |
| Apparent instability at 672 MHz DRAM | Subsequent diagnosis identified the Wi-Fi symptom; initial DRAM fault never isolated | 504 MHz was retained as the distribution reference setting; no proof that 672 MHz itself caused a freeze |
| Whole-system freeze during memory stress | Test allocated approximately 1.2 GiB with about 970 MiB usable RAM and incompressible data in zram; reproduced from SD and at 480 MHz CPU | Memory-pressure test design confounded the earlier result |

The corrected memory test released prior buffers before allocating again. In the last recorded series with the SPI loader configured for 504 MHz DRAM:
- Five of five software reboots succeeded.
- A four-process memory test allocated 150 MiB per process for 25 s, followed by a 650 MiB allocation test; zero errors were reported.
- The highest recorded temperature during that memory qualification was 77°C.
- A runtime watchdog configured to 15 seconds recovered from two saturation experiments, but recovery sometimes took over one minute. The configured timeout is not a measured upper bound for complete reboot.

A software reboot and cold boot are distinct tests. A cold boot was observed for the earlier 672 MHz variant; the final five-reboot record does not establish a repeated cold-power-cycle qualification at 504 MHz.

## 5. Runtime operating point

The full Armbian installation has a separate runtime policy to reduce thermal stress. See [Appendix A](thermal-appendix.md) for measured data, OPPs, CPUFreq settings and kernel thermal trips. This does not change the SPL memory clock and is not part of the Zero recovery kernel.

The tested changes are useful evidence for a board-specific port. They do not establish that the subsequently assembled full PC2 OS image has been booted as a unit or that its SPI toolbox functions have been exercised. No PC2 binary is distributed from this repository.

## References

- [U-Boot: Allwinner Sunxi board support](https://docs.u-boot.org/en/latest/board/allwinner/sunxi.html)
- [Linux: Orange Pi PC2 board Device Tree](https://github.com/torvalds/linux/blob/master/arch/arm64/boot/dts/allwinner/sun50i-h5-orangepi-pc2.dts)
- [Linux MMC binding](https://github.com/torvalds/linux/blob/master/Documentation/devicetree/bindings/mmc/mmc-controller.yaml)
- [Zero case: full technical report](technical-report.md)
