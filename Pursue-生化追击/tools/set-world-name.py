#!/usr/bin/env python3
"""Safely replace the LevelName string in a Bedrock level.dat file."""

from __future__ import annotations

import argparse
import shutil
import struct
from datetime import datetime
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("world", type=Path)
    parser.add_argument("name")
    parser.add_argument("--backup-root", type=Path, required=True)
    args = parser.parse_args()

    world = args.world.resolve()
    level_dat = world / "level.dat"
    if not level_dat.is_file():
        raise SystemExit(f"level.dat 不存在: {level_dat}")

    data = bytearray(level_dat.read_bytes())
    declared_length = struct.unpack_from("<I", data, 4)[0]
    if declared_length != len(data) - 8:
        print(
            f"警告: level.dat 头部长度将修正（声明 {declared_length}，实际 {len(data) - 8}）"
        )
    marker = b"\x08\x09\x00LevelName"
    matches = []
    start = 0
    while True:
        offset = data.find(marker, start)
        if offset < 0:
            break
        matches.append(offset)
        start = offset + 1
    if len(matches) != 1:
        raise SystemExit(f"LevelName 标记数量异常: {len(matches)}")

    marker_offset = matches[0]
    length_offset = marker_offset + len(marker)
    old_length = struct.unpack_from("<H", data, length_offset)[0]
    value_offset = length_offset + 2
    value_end = value_offset + old_length
    old_name = bytes(data[value_offset:value_end]).decode("utf-8", "replace")
    new_value = args.name.encode("utf-8")
    if len(new_value) > 0xFFFF:
        raise SystemExit("新名称过长")

    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    backup = args.backup_root.resolve() / f"{world.name}-{stamp}"
    backup.mkdir(parents=True, exist_ok=False)
    shutil.copy2(level_dat, backup / "level.dat")
    levelname = world / "levelname.txt"
    if levelname.exists():
        shutil.copy2(levelname, backup / "levelname.txt")

    updated = (
        data[:length_offset]
        + struct.pack("<H", len(new_value))
        + new_value
        + data[value_end:]
    )
    struct.pack_into("<I", updated, 4, len(updated) - 8)
    temp = level_dat.with_suffix(".dat.codex-new")
    temp.write_bytes(updated)
    temp.replace(level_dat)
    levelname.write_text(args.name + "\n", encoding="utf-8")

    print(f"旧名称: {old_name}")
    print(f"新名称: {args.name}")
    print(f"备份: {backup}")
    print(f"level.dat: {level_dat.stat().st_size} bytes")


if __name__ == "__main__":
    main()
