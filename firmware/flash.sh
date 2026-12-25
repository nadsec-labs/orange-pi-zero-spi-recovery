#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
set -euo pipefail
umask 077
die() { echo "Refused: $*" >&2; exit 1; }
usage() { echo "Usage: sudo bash $0 IMAGE SHA256SUM_FILE /dev/mtdN [--write]"; exit 2; }
[ "$#" -eq 3 ] || [ "$#" -eq 4 ] || usage
image="$(realpath "$1")"; manifest="$(realpath "$2")"; device="$3"; mode="$(if [ "$#" -eq 4 ]; then printf '%s' "$4"; fi)"
[ -z "$mode" ] || [ "$mode" = --write ] || usage
[ "$EUID" -eq 0 ] || die "Run as root, on the target board"
case "$device" in /dev/mtd*) ;; *) die "Use a whole MTD character device";; esac
name="$(basename "$device")"
[[ "$name" =~ ^mtd[0-9]+$ ]] || die "Invalid MTD device name"
[ -c "$device" ] || die "Target is not an MTD character device"
[ -f /proc/device-tree/compatible ] || die "No board Device Tree"
tr '\0' '\n' </proc/device-tree/compatible | grep -Fxq 'xunlong,orangepi-zero' || die "Only original Orange Pi Zero H2+ is supported"
tr '\0' '\n' </proc/device-tree/compatible | grep -Fxq 'allwinner,sun8i-h2-plus' || die "SoC does not match H2+"
sys="/sys/class/mtd/$name"
[ "$(cat "$sys/name")" = spi0.0 ] || die "Not the unpartitioned SPI0.0 device"
[ "$(cat "$sys/type")" = nor ] || die "Not NOR flash"
[ "$(cat "$sys/size")" = 2097152 ] || die "Unexpected flash size"
[ "$(cat "$sys/erasesize")" = 4096 ] || die "Unexpected erase size"
[ "$(stat -c %s "$image")" = 2097152 ] || die "Image size mismatch"
read -r expected _ < "$manifest"
[[ "$expected" =~ ^[0-9a-fA-F]{64}$ ]] || die "Invalid checksum manifest"
actual="$(sha256sum "$image" | cut -d' ' -f1)"
[ "$actual" = "$(printf '%s' "$expected" | tr '[:upper:]' '[:lower:]')" ] || die "SHA-256 mismatch"
[ "$(dd if="$image" bs=1 skip=4 count=8 status=none)" = eGON.BT0 ] || die "Image signature mismatch"
# Reject any mounted MTD or UBI use, not merely the selected device.
if grep -Eq '(^|[[:space:]])(/dev/mtd(block)?[0-9]+|ubi[0-9]+[:_]|/dev/ubi)' /proc/mounts; then
    die "An MTD/UBI filesystem is mounted"
fi
for attached in /sys/class/ubi/ubi[0-9]*/mtd_num; do
    [ ! -f "$attached" ] || die "An MTD device is attached to UBI"
done
findmnt -n -o SOURCE / | grep -Eq '^/dev/mmcblk[0-9]+p[0-9]+$' || die "Boot Linux from a separate microSD root filesystem"
echo "Verified: $device; original Orange Pi Zero; NOR 2 MiB / 4 KiB; image SHA-256 $actual"
echo "The full image replaces the old firmware and resets the SPI environment."
[ "$mode" = --write ] || { echo "Verification only. No flash write performed."; exit 0; }
command -v flashcp >/dev/null || die "Install mtd-utils first"
[ -t 0 ] || die "Interactive confirmation is required"
echo "Keep stable power and a known-good bootable SD card. This is a whole-chip write."
printf 'Type FLASH %s to proceed: ' "$device"
read -r confirmation
[ "$confirmation" = "FLASH $device" ] || die "Cancelled"
backup="$(mktemp -d "$PWD/spi-backup.XXXXXXXX")"
dd if="$device" of="$backup/original.bin" bs=4096 status=none
[ "$(stat -c %s "$backup/original.bin")" = 2097152 ] || die "Backup length mismatch"
sha256sum "$backup/original.bin" > "$backup/original.bin.sha256"
sync
echo "Private backup saved; do not share raw flash contents: $backup"
flashcp -v "$image" "$device" || die "Programming failed. Do not remove the SD or power off until recovery is planned."
dd if="$device" of="$backup/readback.bin" bs=4096 status=none
cmp "$image" "$backup/readback.bin" || die "Read-back mismatch; keep the SD and backup available"
sync
echo "Byte-for-byte read-back verified. Power off normally before removing the SD for a SPI-only boot test."
