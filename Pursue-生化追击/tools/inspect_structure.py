#!/usr/bin/env python3
"""Inspect blocks in a Bedrock .mcstructure without third-party packages."""

from __future__ import annotations

import argparse
import struct
from pathlib import Path
from typing import Any


class Reader:
    def __init__(self, data: bytes) -> None:
        self.data = data
        self.pos = 0

    def take(self, count: int) -> bytes:
        value = self.data[self.pos : self.pos + count]
        if len(value) != count:
            raise EOFError("Unexpected end of NBT data")
        self.pos += count
        return value

    def unpack(self, fmt: str) -> Any:
        size = struct.calcsize(fmt)
        return struct.unpack(fmt, self.take(size))[0]

    def string(self) -> str:
        return self.take(self.unpack("<H")).decode("utf-8", "replace")

    def payload(self, tag: int) -> Any:
        if tag == 1:
            return self.unpack("<b")
        if tag == 2:
            return self.unpack("<h")
        if tag == 3:
            return self.unpack("<i")
        if tag == 4:
            return self.unpack("<q")
        if tag == 5:
            return self.unpack("<f")
        if tag == 6:
            return self.unpack("<d")
        if tag == 7:
            return self.take(self.unpack("<i"))
        if tag == 8:
            return self.string()
        if tag == 9:
            element_tag = self.unpack("<B")
            count = self.unpack("<i")
            return [self.payload(element_tag) for _ in range(count)]
        if tag == 10:
            result: dict[str, Any] = {}
            while True:
                child_tag = self.unpack("<B")
                if child_tag == 0:
                    return result
                child_name = self.string()
                result[child_name] = self.payload(child_tag)
        if tag == 11:
            return [self.unpack("<i") for _ in range(self.unpack("<i"))]
        if tag == 12:
            return [self.unpack("<q") for _ in range(self.unpack("<i"))]
        raise ValueError(f"Unsupported NBT tag {tag}")


def read_structure(path: Path) -> dict[str, Any]:
    reader = Reader(path.read_bytes())
    root_tag = reader.unpack("<B")
    if root_tag != 10:
        raise ValueError(f"Expected compound root, got tag {root_tag}")
    reader.string()
    return reader.payload(root_tag)


def block_name(palette_entry: dict[str, Any]) -> str:
    return palette_entry["name"].removeprefix("minecraft:")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("structure", type=Path)
    parser.add_argument("--x", type=int, action="append")
    parser.add_argument("--y", type=int, action="append")
    parser.add_argument("--z", type=int, action="append")
    parser.add_argument("--scan-box", nargs=6, type=int)
    parser.add_argument("--find", action="append", default=[])
    args = parser.parse_args()

    root = read_structure(args.structure)
    structure = root["structure"]
    size = root["size"]
    sx, sy, sz = size
    palette = structure["palette"]["default"]["block_palette"]
    indices = structure["block_indices"][0]

    def index(x: int, y: int, z: int) -> int:
        return (x * sy + y) * sz + z

    def at(x: int, y: int, z: int) -> str:
        if not (0 <= x < sx and 0 <= y < sy and 0 <= z < sz):
            return "<outside>"
        palette_index = indices[index(x, y, z)]
        return block_name(palette[palette_index]) if palette_index >= 0 else "air"

    print(f"size={sx},{sy},{sz} palette={len(palette)}")
    if args.x and args.y and args.z:
        for x in args.x:
            for y in args.y:
                for z in args.z:
                    print(f"{x},{y},{z} {at(x, y, z)}")

    if args.scan_box:
        x0, y0, z0, x1, y1, z1 = args.scan_box
        for y in range(y0, y1 + 1):
            for z in range(z0, z1 + 1):
                runs: list[str] = []
                run_start = x0
                previous = at(x0, y, z)
                for x in range(x0 + 1, x1 + 2):
                    current = at(x, y, z) if x <= x1 else "<sentinel>"
                    if current != previous:
                        runs.append(f"x{run_start}-{x - 1}:{previous}")
                        run_start = x
                        previous = current
                if any("air" not in run for run in runs):
                    print(f"y={y} z={z} " + " | ".join(runs))

    for needle in args.find:
        print(f"matches for {needle}:")
        count = 0
        for palette_index, entry in enumerate(palette):
            if needle not in block_name(entry):
                continue
            positions = []
            for flat_index, value in enumerate(indices):
                if value != palette_index:
                    continue
                z = flat_index % sz
                y = (flat_index // sz) % sy
                x = flat_index // (sy * sz)
                positions.append((x, y, z))
                if len(positions) >= 200:
                    break
            print(f"  {block_name(entry)}: {positions}")
            count += 1
        if count == 0:
            print("  none")


if __name__ == "__main__":
    main()
