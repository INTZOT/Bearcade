#!/usr/bin/env python3
"""Prepare the attachable layer for the restored player view-model.

Design (agreed with the Lead, option A):
  * normal + emp gun items keep player view-model rendering.  Their vanilla item sprite must be
    suppressed, so they get an "invisible" attachable that references a real, tiny geometry
    (the 0.0.2 pack used `"geometry": " "` which spammed `geometry not found` -> crash log #3).
  * the five `pursue_*xxx` items stay visible: they are the lobby armour-stand display variants
    (map.ts `ensureGunDisplays` will be switched to them by the Lead).  The existing
    0.0.4 attachables + `models/entity/attachable/*.geo.json` + `render_controllers/attachable_gun.json`
    are therefore kept in the load path.
  * the ten normal/emp attachables are moved out of the load path into docs/ (they would
    double-render a static gun on top of the animated view-model).
  * `bearcade:pursue_p` is not referenced by the restored entity -> no hide attachable is needed
    (holding it shows the normal item sprite, as today).
"""
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RP = ROOT / "resource-pack"
DOCS = ROOT / "docs"
OUT_DIR = DOCS / "legacy-attachable-0.0.4"
HIDE_GEOMETRY_ID = "geometry.pursue_hide"
HIDE_RC_ID = "controller.render.pursue_hide"

GUNS = ["cxs", "hk416", "m249", "m590", "mp5"]
HIDE_VARIANTS = ["", "emp"]          # player-held variants that must be invisible
VISIBLE_VARIANTS = ["xxx"]           # lobby display variants: keep the 0.0.4 static model
TEXTURE = "textures/entity/guns"


def dump(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes((json.dumps(obj, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))


def main() -> None:
    moved = []

    # ---- 1. move normal/emp attachables out of the load path ----
    target = OUT_DIR / "attachables"
    for gun in GUNS:
        for variant in HIDE_VARIANTS:
            name = f"pursue_{gun}{variant}.json"
            src = RP / "attachables" / name
            if src.exists():
                target.mkdir(parents=True, exist_ok=True)
                shutil.move(str(src), str(target / name))
                moved.append(f"attachables/{name}")

    # ---- 2. invisible geometry (valid, single tiny cube so the schema is happy) ----
    hide_geo = {
        "format_version": "1.12.0",
        "minecraft:geometry": [
            {
                "description": {
                    "identifier": HIDE_GEOMETRY_ID,
                    "texture_width": 16,
                    "texture_height": 16,
                    "visible_bounds_width": 0,
                    "visible_bounds_height": 0,
                },
                "bones": [
                    {
                        "name": "root",
                        "pivot": [0, 0, 0],
                        "cubes": [
                            {
                                "origin": [0, 0, 0],
                                "size": [0.001, 0.001, 0.001],
                                "uv": {
                                    "north": {"uv": [0, 0], "uv_size": [0.5, 0.5]},
                                    "east": {"uv": [0, 0], "uv_size": [0.5, 0.5]},
                                    "south": {"uv": [0, 0], "uv_size": [0.5, 0.5]},
                                    "west": {"uv": [0, 0], "uv_size": [0.5, 0.5]},
                                    "up": {"uv": [0, 0], "uv_size": [0.5, 0.5]},
                                    "down": {"uv": [0, 0], "uv_size": [0.5, -0.5]},
                                },
                            }
                        ],
                    }
                ],
            }
        ],
    }
    dump(RP / "models" / "entity" / "hide.geo.json", hide_geo)

    hide_rc = {
        "format_version": "1.8.0",
        "render_controllers": {
            HIDE_RC_ID: {
                "geometry": "Geometry.default",
                "materials": [{"*": "Material.default"}],
                "textures": ["Texture.default"],
            }
        },
    }
    dump(RP / "render_controllers" / "hide.json", hide_rc)

    # ---- 3. one invisible attachable per player-held gun item ----
    for gun in GUNS:
        for variant in HIDE_VARIANTS:
            identifier = f"bearcade:pursue_{gun}{variant}"
            attachable = {
                "format_version": "1.10.0",
                "minecraft:attachable": {
                    "description": {
                        "identifier": identifier,
                        "materials": {"default": "entity_alphatest"},
                        "textures": {"default": TEXTURE},
                        "geometry": {"default": HIDE_GEOMETRY_ID},
                        "render_controllers": [HIDE_RC_ID],
                    }
                },
            }
            dump(RP / "attachables" / f"pursue_{gun}{variant}.json", attachable)

    # ---- 4. report remaining load-path attachables ----
    visible = sorted(p.name for p in (RP / "attachables").glob("*.json"))
    print("moved out of load path:")
    for m in moved:
        print("  ", m)
    print("attachments now in load path:", visible)
    print("hide geometry:", HIDE_GEOMETRY_ID, "| hide rc:", HIDE_RC_ID)

    # ---- 5. move the duplicate / unreferenced geometries out ----
    removed_geo_dir = DOCS / "legacy-player-override" / "removed-from-load-path"
    for rel, why in [
        ("models/entity/cxs.geo.json", "duplicate geometry identifier geometry.cxs"),
        ("models/entity/guns/guns.json", "unreferenced combined geometry.guns (locator warning source)"),
    ]:
        src = RP / rel
        if src.exists():
            dst = removed_geo_dir / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(src), str(dst))
            print(f"moved out: {rel}  ({why})")


if __name__ == "__main__":
    main()
