#!/usr/bin/env python3
"""Generate resource-pack/entity/player.entity.json.

Base = official vanilla client player entity for MC 1.26.40 (docs/vanilla-reference-1.26.40)
so that the override keeps the *current* engine contract (format_version, scripts.variables,
pre_animation, animations map).  Gun view-model hooks are re-added from the legacy 0.0.2
override (docs/legacy-player-override/player.entity.json), minus everything that depended
on the removed behavior-side player override (skin_id / variant driven back guns, sight,
p / d / loading models).

Differences vs. the legacy file (each one is a crash-risk fix):
  * spear pre_animation block dropped: those queries (query.kinetic_weapon_*) belong to the
    old vanilla snapshot; current vanilla moved the logic out of JSON.  Keeping them risks
    per-frame Molang errors.
  * variable.melee_spear_equipped and every other variable referenced by
    controller.animation.player.root is declared public (unknown-variable crash root cause).
  * render controllers that were driven by behavior-side minecraft:skin_id / minecraft:variant
    are not restored (no behavior override any more): b_* back guns, d, p, loading.
  * controller.render.sight now reads the virtual-crosshair toggle item from hotbar slot 8
    (query.scoreboard cannot be used in render controllers: server-side only).
  * render controllers are mutually exclusive on the main-hand item, so only one gun
    geometry is rendered at a time.
  * duplicate geometry identifier geometry.cxs and the unreferenced combined geometry.guns
    were moved out of the pack (see docs/legacy-player-override/removed-from-load-path/).
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]          # Pursue-生化追击
RP = ROOT / "resource-pack"
VANILLA = ROOT / "docs" / "vanilla-reference-1.26.40" / "entity" / "player.entity.json"
LEGACY = ROOT / "docs" / "legacy-player-override" / "player.entity.json"
OUT = RP / "entity" / "player.entity.json"

# Variables referenced by controller.animation.player.root (vanilla
# player.animation_controllers.json, identical set in 1.21.130 and 1.26.40).
# Vanilla itself only declares six of them; every remaining one is added here so the
# override can never hit "unhandled request for unknown variable".
ALL_CONTROLLER_VARIABLES = [
    "variable.fp_melee_spear_use_attachable_rotation_z",
    "variable.tp_melee_spear_use_attachable_rotation_z",
    "variable.fp_melee_spear_attack_attachable_rotation_z",
    "variable.tp_melee_spear_attack_attachable_position_z",
    "variable.attack_time",
    "variable.item_use_normalized",
    "variable.melee_spear_equipped",
    "variable.bob_animation",
    "variable.damage_nearby_mobs",
    "variable.is_brandishing_spear",
    "variable.is_first_person",
    "variable.is_holding_spyglass",
    "variable.is_paperdoll",
    "variable.is_tooting_goat_horn",
    "variable.is_using_brush",
    "variable.is_using_vr",
    "variable.map_face_icon",
    "variable.swim_amount",
    "variable.use_item_interval_progress",
    "variable.use_item_startup_progress",
]

GUN_ANIMATIONS = {
    # controller short names driven from scripts.animate -> client controllers
    "cxs.con": "controller.animation.cxs",
    "hk416.con": "controller.animation.hk416",
    "m249.con": "controller.animation.m249",
    "m590.con": "controller.animation.m590",
    "mp5.con": "controller.animation.mp5",
    # cxs view-model
    "cxs": "animation.cxs",
    "cxs_hold": "animation.cxs_hold",
    "cxs_shoot": "animation.cxs_shoot",
    "cxs_reload1": "animation.cxs_reload1",
    "cxs_reload2": "animation.cxs_reload2",
    "cxs_aim": "animation.cxs_aim",
    "cxs_aimdone": "animation.cxs_aimdone",
    "cxs_aimhold": "animation.cxs_aimhold",
    "cxs_aimshoot": "animation.cxs_aimshoot",
    # hk416 view-model
    "hk416": "animation.hk416",
    "hk416_hold": "animation.hk416_hold",
    "hk416_emp": "animation.hk416_emp",
    "hk416_emp2": "animation.hk416_emp2",
    "hk416_shoot": "animation.hk416_shoot",
    "hk416_reload1": "animation.hk416_reload1",
    "hk416_reload2": "animation.hk416_reload2",
    "hk416_aim": "animation.hk416_aim",
    "hk416_aimdone": "animation.hk416_aimdone",
    "hk416_aiming": "animation.hk416_aiming",
    "hk416_aimshoot": "animation.hk416_aimshoot",
    # m249 view-model
    "m249": "animation.m249",
    "m249_hold": "animation.m249_hold",
    "m249_emp": "animation.m249_emp",
    "m249_emp2": "animation.m249_emp2",
    "m249_shoot": "animation.m249_shoot",
    "m249_reload1": "animation.m249_reload1",
    "m249_reload2": "animation.m249_reload2",
    "m249_aim": "animation.m249_aim",
    "m249_aimdone": "animation.m249_aimdone",
    "m249_aiming": "animation.m249_aiming",
    "m249_aimshoot": "animation.m249_aimshoot",
    # mp5 view-model
    "mp5": "animation.mp5",
    "mp5_hold": "animation.mp5_hold",
    "mp5_shoot": "animation.mp5_shoot",
    "mp5_reload1": "animation.mp5_reload1",
    "mp5_reload2": "animation.mp5_reload2",
    "mp5_aim": "animation.mp5_aim",
    "mp5_aimdone": "animation.mp5_aimdone",
    "mp5_aiming": "animation.mp5_aiming",
    "mp5_aimshoot": "animation.mp5_aimshoot",
    # m590 view-model
    "m590": "animation.m590",
    "m590_hold": "animation.m590_hold",
    "m590_shoot": "animation.m590_shoot",
    "m590_reload1": "animation.m590_reload1",
    "m590_reload2": "animation.m590_reload2",
    "m590_reload3": "animation.m590_reload3",
    "m590_fast": "animation.m590_fast",
    "m590_aim": "animation.m590_aim",
    "m590_emp": "animation.m590_emp",
    "m590_emp2": "animation.m590_emp2",
    "m590_aimdone": "animation.m590_aimdone",
    "m590_aiming": "animation.m590_aiming",
    "m590_aimshoot": "animation.m590_aimshoot",
}

GUN_ITEM_NAMES = {
    "mp5": ["bearcade:pursue_mp5", "bearcade:pursue_mp5emp", "bearcade:pursue_mp5xxx"],
    "hk416": ["bearcade:pursue_hk416", "bearcade:pursue_hk416emp", "bearcade:pursue_hk416xxx"],
    "m249": ["bearcade:pursue_m249", "bearcade:pursue_m249emp", "bearcade:pursue_m249xxx"],
    "m590": ["bearcade:pursue_m590", "bearcade:pursue_m590emp", "bearcade:pursue_m590xxx"],
    "cxs": ["bearcade:pursue_cxs", "bearcade:pursue_cxsemp", "bearcade:pursue_cxsxxx"],
}

# Virtual crosshair: the preparation-lobby toggle keeps exactly one of
# bearcade:pursue_sight / bearcade:pursue_nosight in locked hotbar slot 8
# (0-based hotbar index).  query.scoreboard is server-side only, so the item in
# that locked slot is the client-visible state carrier.
CROSSHAIR_ON_CONDITION = "query.is_item_name_any('slot.hotbar', 8, 'bearcade:pursue_sight')"
FIRST_PERSON = "variable.is_first_person"

ANY_GUN_CONDITION = "||".join(
    f"query.is_item_name_any('slot.weapon.mainhand', '{item}')"
    for items in GUN_ITEM_NAMES.values()
    for item in items
)


def build() -> dict:
    vanilla = json.loads(VANILLA.read_text(encoding="utf-8-sig"))
    desc = vanilla["minecraft:client_entity"]["description"]

    # --- materials: vanilla set + the emissive material used by the sight controller ---
    desc["materials"]["emmisive_alpha"] = "entity_emissive_alpha"

    # --- textures: vanilla set + the gun texture atlas ---
    desc["textures"]["guns"] = "textures/entity/guns"

    # --- geometry: vanilla set + restored view-model / sight / fake-arm geometries ---
    desc["geometry"].update({
        "fakearm": "geometry.fakearm",
        "mp5": "geometry.mp5",
        "hk416": "geometry.hk416",
        "m249": "geometry.m249",
        "m590": "geometry.m590",
        "cxs": "geometry.cxs",
        "sight": "geometry.sight",
    })

    # --- scripts ---
    scripts = desc["scripts"]
    scripts["variables"] = {name: "public" for name in ALL_CONTROLLER_VARIABLES}
    # animate: vanilla root controller + our five gun client controllers.
    scripts["animate"] = ["root", "cxs.con", "hk416.con", "m249.con", "mp5.con", "m590.con"]

    # --- animations map: vanilla set + view-model animations ---
    desc["animations"].update(GUN_ANIMATIONS)

    # --- render controllers: vanilla renders + mutually exclusive gun view-models ---
    rcs = list(desc["render_controllers"])
    for gun, items in GUN_ITEM_NAMES.items():
        condition = "||".join(
            f"query.is_item_name_any('slot.weapon.mainhand', '{item}')" for item in items
        )
        rcs.append({f"controller.render.{gun}": condition})
    # fake first-person arms: rendered together with any gun view-model
    rcs.append({"controller.render.fakearm": ANY_GUN_CONDITION})
    # virtual crosshair: only for the local player, only in first person, only when the
    # lobby toggle item in hotbar slot 8 says "on".
    rcs.append({"controller.render.sight": f"{CROSSHAIR_ON_CONDITION} && {FIRST_PERSON}"})
    desc["render_controllers"] = rcs

    return vanilla


def main() -> None:
    entity = build()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    # 2-space indent + LF, no BOM, deterministically ordered (dict order preserved)
    text = json.dumps(entity, indent=2, ensure_ascii=False) + "\n"
    OUT.write_bytes(text.encode("utf-8"))
    print(f"wrote {OUT} ({len(text.encode('utf-8'))} bytes)")
    # cross-check with the legacy file: every restored animation/RC must exist in the pack
    legacy = json.loads(LEGACY.read_text(encoding="utf-8-sig"))["minecraft:client_entity"]["description"]
    missing_geo = [v for v in desc_geometry(entity) if v not in legacy["geometry"].values()]
    print("geometry entries not present in legacy override (vanilla expected):", missing_geo)
    print("render controllers:", json.dumps(entity["minecraft:client_entity"]["description"]["render_controllers"], ensure_ascii=False, indent=1))


def desc_geometry(entity):
    return list(entity["minecraft:client_entity"]["description"]["geometry"].values())


if __name__ == "__main__":
    main()
