#!/usr/bin/env python3
"""Inspect viewmodel geometry: SIGHT/sss bones, arms, and animation channels."""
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


print("== SIGHT / sss / fake-arm bones in geometries ==")
for p in sorted((RP / "models").rglob("*.json")):
    for g in geometries(p):
        bones = []
        walk(g.get("bones"), bones)
        ident = g.get("description", {}).get("identifier")
        for b in bones:
            if b.get("name") in ("SIGHT", "sss", "leftArmFake", "rightArmFake",
                                 "leftArmfake", "rightArmfake", "leftItem2"):
                cubes = b.get("cubes") or []
                print(f"  {ident:28s} {p.relative_to(RP).as_posix():42s} bone={b['name']:14s} "
                      f"pivot={b.get('pivot')} parent={b.get('parent')} cubes={len(cubes)}")

print()
print("== animation channel summary per gun animation ==")
for p in sorted((RP / "animations").rglob("*.json")):
    data = json.loads(p.read_text(encoding="utf-8-sig"))
    anims = data.get("animations") or {}
    for aid, adata in anims.items():
        if not isinstance(adata, dict) or "bones" not in adata:
            continue
        parts = []
        for bname, bdata in adata["bones"].items():
            chans = list(bdata.keys()) if isinstance(bdata, dict) else []
            # detect scale-zero on body parts
            scale = bdata.get("scale") if isinstance(bdata, dict) else None
            parts.append(f"{bname}[{','.join(chans)}]")
        if aid in ("animation.mp5_hold", "animation.cxs_hold", "animation.hk416_hold",
                   "animation.m249_hold", "animation.m590_hold", "animation.p"):
            print(f"  -- {aid}")
            for item in parts:
                print(f"     {item}")
