#!/usr/bin/env python3
"""Cross-check: every bone targeted by a client animation exists in at least one geometry
rendered by the restored client player entity (or is a known vanilla bone)."""
import json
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
    for g in (geo if isinstance(geo, list) else [geo]):
        if isinstance(g, dict):
            yield g


# geometries referenced by the restored entity
entity = json.loads((RP / "entity" / "player.entity.json").read_text(encoding="utf-8-sig"))
desc = entity["minecraft:client_entity"]["description"]
entity_geos = set(desc["geometry"].values())

geo_bones = {}
for p in (RP / "models").rglob("*.json"):
    for g in geometries(p):
        ident = g.get("description", {}).get("identifier")
        if ident not in entity_geos:
            continue
        bones = []
        walk(g.get("bones"), bones)
        geo_bones[ident] = {b.get("name") for b in bones}

union_bones = set().union(*geo_bones.values()) if geo_bones else set()
# vanilla player/humanoid bones that vanilla animations animate; our animations should not rely
# on them but the animations are only merged on top of our geometries, so only warn for pack bones.
mapped_anims = {v for k, v in (desc.get("animations") or {}).items() if v.startswith("animation.")}
pack_anim_bones = set()
for p in (RP / "animations").glob("*.json"):
    data = json.loads(p.read_text(encoding="utf-8-sig"))
    for aid, adata in (data.get("animations") or {}).items():
        if aid not in mapped_anims:
            continue
        if isinstance(adata, dict):
            pack_anim_bones |= set((adata.get("bones") or {}).keys())

missing = sorted(pack_anim_bones - union_bones)
print(f"entity geometries ({len(geo_bones)}):")
for ident, bones in sorted(geo_bones.items()):
    print(f"  {ident:28s} bones={len(bones)}")
print()
print(f"bones targeted by pack animations: {len(pack_anim_bones)}")
if missing:
    print("BONES NOT FOUND IN ANY RENDERED GEOMETRY:")
    for b in missing:
        print("  -", b)
else:
    print("all animation bones resolved against rendered geometries")

# which animation ids each geometry can host (bone-wise, rough)
