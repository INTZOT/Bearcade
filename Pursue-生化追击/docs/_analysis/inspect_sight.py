#!/usr/bin/env python3
"""Show SIGHT bone cube + SIGHT/sss animation channels in the viewmodel geometries."""
import json
from pathlib import Path

RP = Path(__file__).resolve().parents[2] / "resource-pack"
GUNS = ["cxs", "hk416", "m249", "m590", "mp5"]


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


print("== SIGHT cube in each gun viewmodel geometry ==")
for g in geometries(RP / "models/entity/guns/mp5.geo.json"):
    bones = []
    walk(g.get("bones"), bones)
    for b in bones:
        if b.get("name") == "SIGHT":
            print(f"  {g['description']['identifier']} SIGHT: {json.dumps(b, ensure_ascii=False)}")
for g in geometries(RP / "models/entity/guns/m249.geo.json"):
    bones = []
    walk(g.get("bones"), bones)
    for b in bones:
        if b.get("name") == "SIGHT":
            print(f"  {g['description']['identifier']} SIGHT: {json.dumps(b, ensure_ascii=False)}")

print()
print("== SIGHT / sss keyframes per animation ==")
for gun in GUNS:
    p = RP / "animations" / f"{gun}.animation.json"
    data = json.loads(p.read_text(encoding="utf-8-sig"))
    for aid, adata in (data.get("animations") or {}).items():
        if not isinstance(adata, dict):
            continue
        bones = adata.get("bones") or {}
        for target in ("SIGHT", "sss"):
            if target in bones:
                print(f"  {aid:26s} {target}: {json.dumps(bones[target], ensure_ascii=False)[:400]}")
