#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
set -euo pipefail
export LC_ALL=C TZ=UTC
export SOURCE_DATE_EPOCH=1798156800 KBUILD_BUILD_USER=builder KBUILD_BUILD_HOST=localhost
export KBUILD_BUILD_TIMESTAMP="$(date -u -d "@$SOURCE_DATE_EPOCH" '+%a %b %d %T UTC %Y')"
export KBUILD_BUILD_VERSION=1
if [ "$#" -ne 6 ]; then
    echo "Usage: $0 PRISTINE_UBOOT_TREE LINUX_TREE BUSYBOX_TREE ARM_GCC_PREFIX MUSL_GCC_PREFIX NEW_OUTPUT_DIR" >&2
    exit 2
fi
root="$(cd "$(dirname "$0")" && pwd)"
ub="$(realpath "$1")"; linux="$(realpath "$2")"; bb="$(realpath "$3")"
arm="$4"; musl="$5"; output="$6"; jobs="$(printenv JOBS || echo 8)"
test ! -e "$output" || { echo "Output directory must not exist" >&2; exit 2; }
mkdir -p "$output"; output="$(realpath "$output")"
case "$output" in *[[:space:]]*) echo "Output directory must not contain whitespace" >&2; exit 2;; esac
for cmd in make git python3 fdtput dtc; do command -v "$cmd" >/dev/null; done
command -v "$arm"gcc >/dev/null
command -v "$musl"gcc >/dev/null
mkdir "$output/uboot" "$output/uboot-src" "$output/busybox" "$output/linux" "$output/rootfs" "$output/dist"
cp -a "$ub/." "$output/uboot-src/"
cd "$output/uboot-src"
git apply --check "$root/patches/u-boot-v2024.01.patch"
git apply "$root/patches/u-boot-v2024.01.patch"
cp "$root/configs/u-boot.config" "$output/uboot/.config"
make O="$output/uboot" ARCH=arm CROSS_COMPILE="$arm" NO_PYTHON=1 olddefconfig
make O="$output/uboot" ARCH=arm CROSS_COMPILE="$arm" NO_PYTHON=1 -j "$jobs" > "$output/uboot-build.log" 2>&1
cp "$output/uboot/u-boot-sunxi-with-spl.bin" "$output/dist/u-boot.bin"

cp "$root/configs/busybox.config" "$output/busybox/.config"
make -C "$bb" O="$output/busybox" CROSS_COMPILE="$musl" oldconfig </dev/null > "$output/busybox-config.log" 2>&1
make -C "$bb" O="$output/busybox" CROSS_COMPILE="$musl" -j "$jobs" > "$output/busybox-build.log" 2>&1
install -m 755 "$output/busybox/busybox" "$output/rootfs/busybox"
install -m 755 "$root/rootfs/init" "$root/rootfs/menu" "$output/rootfs/"
sed "s|@ROOTFS@|$output/rootfs|g" "$root/rootfs/initramfs.list.in" > "$output/rootfs/initramfs.list"

cp "$root/configs/linux.config" "$output/linux/.config"
"$linux/scripts/config" --file "$output/linux/.config" --set-str INITRAMFS_SOURCE "$output/rootfs/initramfs.list"
make -C "$linux" O="$output/linux" ARCH=arm CROSS_COMPILE="$arm" olddefconfig
make -C "$linux" O="$output/linux" ARCH=arm CROSS_COMPILE="$arm" -j "$jobs" zImage allwinner/sun8i-h2-plus-orangepi-zero.dtb > "$output/linux-build.log" 2>&1
cp "$output/linux/arch/arm/boot/zImage" "$output/dist/zImage"
cp "$output/linux/arch/arm/boot/dts/allwinner/sun8i-h2-plus-orangepi-zero.dtb" "$output/dist/zero.dtb"
# Linux gadget claims PHY0; disable the competing host controllers only.
fdtput -t s "$output/dist/zero.dtb" /soc/usb@1c1a000 status disabled
fdtput -t s "$output/dist/zero.dtb" /soc/usb@1c1a400 status disabled
[ "$(fdtget -t s "$output/dist/zero.dtb" /soc/usb@1c1a000 status)" = disabled ]
[ "$(fdtget -t s "$output/dist/zero.dtb" /soc/usb@1c1a400 status)" = disabled ]
[ "$(fdtget -t s "$output/dist/zero.dtb" /soc/usb@1c19000 dr_mode)" = peripheral ]
python3 "$root/pack.py" "$output/dist"
cd "$output/dist"
sha256sum spi-recovery.bin > spi-recovery.bin.sha256
echo "Build complete. Inspect the resulting image before flashing."
