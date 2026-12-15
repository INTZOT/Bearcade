#!/usr/bin/env python3
"""Per-bone cube counts for viewmodel geometries (to understand third-person overlap)."""
import json
from pathlib import Path

RP = Path(__file__).resolve().parents[2] / "resource-pack"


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


for rel in ["models/entity/guns/mp5.geo.json", "models/entity/guns/cxs.geo.json",
            "models/entity/guns/guns.json", "models/entity/cxs.geo.json",
            "models/entity/fakearm.geo.json"]:
    print(f"== {rel} ==")
    for g in geometries(RP / rel):
        bones = []
        walk(g.get("bones"), bones)
        for b in bones:
            n = len(b.get("cubes") or [])
            if n:
                print(f"   {b.get('name'):16s} parent={str(b.get('parent')):14s} cubes={n}")
    print()
