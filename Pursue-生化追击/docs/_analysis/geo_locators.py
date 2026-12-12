#!/usr/bin/env python3
"""Dump geometry identifiers (file mapping, duplicates) and locators (exact)."""
import hashlib
import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RP = ROOT / "resource-pack"


def walk(bones, out):
    for b in bones or []:
        out.append(b)
        walk(b.get("bones"), out)


def geometries(path):
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    geo = data.get("minecraft:geometry")
    if geo is None:
        return
    items = geo if isinstance(geo, list) else [geo]
    for g in items:
        if isinstance(g, dict):
            yield g


def main():
    by_id = defaultdict(list)
    print("== geometry identifier -> files (duplicates flagged) ==")
    for p in sorted((RP / "models").rglob("*.json")):
        rel = p.relative_to(RP).as_posix()
        digest = hashlib.sha256(p.read_bytes()).hexdigest()[:12]
        for g in geometries(p):
            ident = g.get("description", {}).get("identifier")
            by_id[ident].append((rel, digest))
    for ident, entries in sorted(by_id.items()):
        flag = "  <<< DUPLICATE IDENTIFIER" if len(entries) > 1 else ""
        print(f"  {ident:30s} {entries}{flag}")
    print()
    print("== locators (exact values) ==")
    for p in sorted((RP / "models").rglob("*.json")):
        rel = p.relative_to(RP).as_posix()
        for g in geometries(p):
            ident = g.get("description", {}).get("identifier")
            bones = []
            walk(g.get("bones"), bones)
            locs = []
            for b in bones:
                for name, val in (b.get("locators") or {}).items():
                    locs.append((name, b.get("name"), val))
            if locs:
                print(f"  -- {ident} [{rel}]")
                for name, bone, val in locs:
                    print(f"     {name:28s} on bone {bone:14s} = {val}")


if __name__ == "__main__":
    main()
