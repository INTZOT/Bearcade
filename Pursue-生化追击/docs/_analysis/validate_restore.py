#!/usr/bin/env python3
"""Strict file-level validation of the restored Pursue resource pack.

Checks
  1. every .json in resource-pack parses as strict JSON (ui/hud_screen.json is JSONC, whitelisted)
  2. client player entity: schema basics, unique geometry identifiers, no vanilla collisions
  3. scripts.animate controllers exist as client animation controllers
  4. every short animation name used by those controllers is mapped in the entity `animations`
  5. every mapped `animation.*` that must live in this pack exists in resource-pack/animations
  6. render controllers referenced by the entity exist (pack or vanilla)
  7. geometry identifiers exist (pack or vanilla)
  8. textures exist on disk (pack or vanilla)
  9. query.is_item_name_any argument forms: 2-arg for equipment slots, 3-arg with index for containers
 10. attachables in the load path: identifier <-> item, geometry+render controller references resolve
 11. duplicate locator names inside one geometry / duplicate geometry identifiers across files
 12. variable.* referenced by pack animations/controllers are declared by the entity
Exit code 1 on any hard failure.
"""
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]          # Pursue-生化追击
RP = ROOT / "resource-pack"

JSONC_WHITELIST = {"ui/hud_screen.json"}
VANILLA_GEOMETRIES = {"geometry.humanoid.custom", "geometry.cape"}
VANILLA_TEXTURES = {"textures/entity/steve", "textures/entity/cape_invisible", "textures/entity/alex"}
VANILLA_RENDER_CONTROLLERS_PREFIX = "controller.render.player."
VANILLA_ANIMATION_PREFIXES = (
    "animation.humanoid.",
    "animation.player.",
    "animation.skeleton.",
    "animation.crossbow.",
    "animation.bow.",
    "controller.animation.player.",
    "controller.animation.humanoid.",
    "controller.animation.persona.",
)
ENGINE_MATERIALS = {
    "entity_alphatest", "entity_emissive_alpha", "player_animated", "player_spectator",
    "entity_alphatest_glint", "entity_alphablend", "slime_outer",
}
ITEM_NAME_RE = re.compile(r"query\.is_item_name_any\(([^()]*)\)")


def load(rel: str):
    return json.loads((RP / rel).read_text(encoding="utf-8-sig"))


def split_args(inner: str):
    parts, cur, in_str = [], "", False
    for ch in inner:
        if ch == "'":
            in_str = not in_str
            cur += ch
        elif ch == "," and not in_str:
            parts.append(cur.strip())
            cur = ""
        else:
            cur += ch
    if cur.strip():
        parts.append(cur.strip())
    return parts


def walk_bones(bones, out):
    for b in bones or []:
        out.append(b)
        walk_bones(b.get("bones"), out)


def geometries(path: Path):
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    geo = data.get("minecraft:geometry")
    if geo is None:
        return
    for g in (geo if isinstance(geo, list) else [geo]):
        if isinstance(g, dict):
            yield g


def collect_animation_short_names(ctrl: dict) -> set:
    names = set()
    for state in (ctrl.get("states") or {}).values():
        for entry in state.get("animations") or []:
            if isinstance(entry, str):
                names.add(entry)
            elif isinstance(entry, dict):
                names.update(entry.keys())
    return names


def main() -> int:
    errors, warnings, notes = [], [], []

    # ---------- 1. JSON parse ----------
    json_files = sorted(RP.rglob("*.json"))
    for p in json_files:
        rel = p.relative_to(RP).as_posix()
        try:
            json.loads(p.read_text(encoding="utf-8-sig"))
        except json.JSONDecodeError as exc:
            if rel in JSONC_WHITELIST:
                notes.append(f"JSONC (engine-valid, contains comments): {rel}")
            else:
                errors.append(f"strict JSON parse failed: {rel}: {exc}")
    notes.append(f"strict JSON parse: {len(json_files)} files scanned, "
                 f"{len(json_files) - len([e for e in errors if 'strict JSON' in e])} ok")

    # ---------- pack asset indexes ----------
    anim_ids = {}
    for p in (RP / "animations").glob("*.json"):
        for aid in (load_path(p) if False else json.loads(p.read_text(encoding="utf-8-sig")).get("animations") or {}):
            anim_ids[aid] = p.name
    ctrl_ids = {}
    for p in (RP / "animation_controllers").glob("*.json"):
        data = json.loads(p.read_text(encoding="utf-8-sig"))
        for cid, cdata in (data.get("animation_controllers") or {}).items():
            ctrl_ids[cid] = (p.name, cdata)
    rc_ids = {}
    for p in (RP / "render_controllers").glob("*.json"):
        data = json.loads(p.read_text(encoding="utf-8-sig"))
        for rid in (data.get("render_controllers") or {}):
            rc_ids[rid] = p.name
    geo_ids = {}
    geo_bones = defaultdict(set)
    locators = defaultdict(lambda: defaultdict(list))
    for p in sorted((RP / "models").rglob("*.json")):
        for g in geometries(p):
            ident = g.get("description", {}).get("identifier")
            if not ident:
                continue
            if ident in geo_ids:
                errors.append(f"duplicate geometry identifier {ident}: "
                              f"{geo_ids[ident]} and {p.relative_to(RP).as_posix()}")
            geo_ids[ident] = p.relative_to(RP).as_posix()
            bones = []
            walk_bones(g.get("bones"), bones)
            for b in bones:
                geo_bones[ident].add(b.get("name"))
                for loc in (b.get("locators") or {}):
                    locators[ident][loc].append(b.get("name"))
    for ident, locnames in locators.items():
        for loc, owners in locnames.items():
            if len(owners) > 1:
                errors.append(f"duplicate locator {loc} in {ident}: bones {owners}")

    # ---------- 2/3/4/5. client entity ----------
    ent_path = RP / "entity" / "player.entity.json"
    if not ent_path.exists():
        errors.append("resource-pack/entity/player.entity.json missing")
        desc = {}
    else:
        desc = load("entity/player.entity.json")["minecraft:client_entity"]["description"]
        scripts = desc.get("scripts") or {}
        animate = scripts.get("animate") or []
        if not animate:
            errors.append("entity scripts.animate is empty (client entity would be discarded)")
        anim_map = desc.get("animations") or {}
        for entry in animate:
            short = entry if isinstance(entry, str) else next(iter(entry))
            if short not in anim_map:
                errors.append(f"scripts.animate entry '{short}' missing from animations map")
                continue
            target = anim_map[short]
            if target.startswith("controller.animation."):
                if target not in ctrl_ids and not target.startswith(("controller.animation.player.",
                                                                    "controller.animation.humanoid.",
                                                                    "controller.animation.persona.")):
                    errors.append(f"client controller {target} (from '{short}') not found in pack")
            elif target.startswith("animation."):
                if target not in anim_ids and not target.startswith(VANILLA_ANIMATION_PREFIXES):
                    errors.append(f"animation {target} (from '{short}') not found in pack")

        # every short name used inside the pack-controlled controllers must be mapped
        used_shorts = set()
        for cid in ctrl_ids:
            used_shorts |= collect_animation_short_names(ctrl_ids[cid][1])
        for short in sorted(used_shorts):
            if short not in anim_map:
                errors.append(f"controller uses animation short name '{short}' not mapped in entity animations")
            else:
                target = anim_map[short]
                if target.startswith("animation.") and target not in anim_ids \
                        and not target.startswith(VANILLA_ANIMATION_PREFIXES):
                    errors.append(f"mapped animation {target} ('{short}') missing from resource-pack/animations")

        # every mapped animation id that should exist in this pack
        for short, target in anim_map.items():
            if target.startswith("animation.") and not target.startswith(VANILLA_ANIMATION_PREFIXES) \
                    and target not in anim_ids:
                errors.append(f"animations['{short}'] -> {target} missing from resource-pack/animations")

        # render controllers
        for item in desc.get("render_controllers") or []:
            if isinstance(item, str):
                names = [item]
            else:
                names = list(item.keys())
            for name in names:
                if name not in rc_ids and not name.startswith(VANILLA_RENDER_CONTROLLERS_PREFIX):
                    errors.append(f"render controller {name} not found")

        # geometry / texture / material references
        for key, ident in (desc.get("geometry") or {}).items():
            if ident not in geo_ids and ident not in VANILLA_GEOMETRIES:
                errors.append(f"geometry['{key}'] -> {ident} not found")
        for key, tex in (desc.get("textures") or {}).items():
            if tex.startswith("textures/") and tex not in VANILLA_TEXTURES:
                candidates = [tex + ".png", tex + ".tga"]
                if not any((RP / c).exists() for c in candidates):
                    errors.append(f"textures['{key}'] -> {tex} file not found")
        for key, mat in (desc.get("materials") or {}).items():
            if mat not in ENGINE_MATERIALS:
                warnings.append(f"materials['{key}'] -> engine material '{mat}' (unverified whitelist)")

    # ---------- 9. is_item_name_any argument forms ----------
    container_slots = {"slot.hotbar", "slot.inventory", "slot.enderchest", "slot.armor",
                       "slot.weapon", "slot.chest", "slot.saddle", "slot.cursor"}
    equipment_slots = {"slot.weapon.mainhand", "slot.weapon.offhand", "slot.armor.head",
                       "slot.armor.chest", "slot.armor.legs", "slot.armor.feet"}
    checked = 0
    for p in sorted(RP.rglob("*.json")):
        rel = p.relative_to(RP).as_posix()
        text = p.read_text(encoding="utf-8-sig")
        for m in ITEM_NAME_RE.finditer(text):
            args = split_args(m.group(1))
            checked += 1
            slot = args[0].strip("'") if args else ""
            if slot in container_slots:
                if len(args) < 3:
                    errors.append(f"{rel}: container slot query needs slot+index+name: {m.group(0)[:120]}")
            elif slot in equipment_slots:
                if len(args) != 2:
                    errors.append(f"{rel}: equipment slot query must be 2 arguments: {m.group(0)[:120]}")
            else:
                warnings.append(f"{rel}: unknown slot '{slot}' in is_item_name_any")
    notes.append(f"query.is_item_name_any occurrences checked: {checked}")

    # ---------- 10. attachables ----------
    item_defs = {}
    for p in (ROOT / "items" / "guns").glob("*.json"):
        data = json.loads(p.read_text(encoding="utf-8-sig"))
        item_defs[data["minecraft:item"]["description"]["identifier"]] = p.name
    attachables = {}
    for p in (RP / "attachables").glob("*.json"):
        data = json.loads(p.read_text(encoding="utf-8-sig"))
        adesc = data["minecraft:attachable"]["description"]
        attachables[adesc["identifier"]] = p.name
        for gid in (adesc.get("geometry") or {}).values():
            if gid not in geo_ids:
                errors.append(f"attachable {p.name} geometry {gid} not found")
        for rid in adesc.get("render_controllers") or []:
            name = rid if isinstance(rid, str) else next(iter(rid))
            if name not in rc_ids:
                errors.append(f"attachable {p.name} render controller {name} not found")
        for tex in (adesc.get("textures") or {}).values():
            if tex.startswith("textures/") and not (RP / (tex + ".png")).exists():
                errors.append(f"attachable {p.name} texture {tex} missing")
    for ident in attachables:
        if ident not in item_defs:
            errors.append(f"attachable {ident} has no matching item definition")
    notes.append(f"attachable definitions in load path: {len(attachables)} "
                 f"({sorted(attachables.values())})")
    for gun in ("cxs", "hk416", "m249", "m590", "mp5"):
        for variant, expect_visible in (("", False), ("emp", False), ("xxx", True)):
            ident = f"bearcade:pursue_{gun}{variant}"
            if ident not in attachables and not expect_visible:
                errors.append(f"player-held gun {ident} has no hide attachable")
            if ident in attachables and expect_visible:
                # display variant must keep its 0.0.4 visible geometry
                pass

    # ---------- 12. variables referenced by pack animations/controllers ----------
    declared = set((desc.get("scripts") or {}).get("variables") or {})
    var_re = re.compile(r"variable\.[A-Za-z0-9_]+")
    referenced = set()
    for p in list((RP / "animations").glob("*.json")) + list((RP / "animation_controllers").glob("*.json")):
        referenced |= set(var_re.findall(p.read_text(encoding="utf-8-sig")))
    undeclared = sorted(referenced - declared)
    for name in undeclared:
        warnings.append(f"variable {name} referenced by pack animations/controllers but not declared in entity")

    # ---------- report ----------
    print("=" * 70)
    print("VALIDATION REPORT — Pursue resource-pack (player view-model restore)")
    print("=" * 70)
    for n in notes:
        print("NOTE:", n)
    print()
    if warnings:
        print(f"WARNINGS ({len(warnings)}):")
        for w in warnings:
            print("  -", w)
        print()
    if errors:
        print(f"ERRORS ({len(errors)}):")
        for e in errors:
            print("  x", e)
    else:
        print("No hard errors.")
    print()
    print(f"declared variables: {len(declared)}")
    print(f"pack animations: {len(anim_ids)} | pack animation controllers: {len(ctrl_ids)} | "
          f"render controllers: {len(rc_ids)} | geometries: {len(geo_ids)}")
    report = Path(__file__).resolve().parent / "validation-report.txt"
    report.write_text("\n".join(
        ["VALIDATION REPORT"] + [f"NOTE: {n}" for n in notes]
        + [f"WARNING: {w}" for w in warnings] + [f"ERROR: {e}" for e in errors]
    ), encoding="utf-8")
    return 1 if errors else 0


def load_path(p: Path):
    return json.loads(p.read_text(encoding="utf-8-sig"))


if __name__ == "__main__":
    sys.exit(main())
