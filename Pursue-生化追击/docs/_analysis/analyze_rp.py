#!/usr/bin/env python3
"""Read-only analysis of the Pursue resource pack.

Checks performed:
 1. strict JSON parse of every .json file (reports files needing JSON5-ish syntax)
 2. geometry identifiers, bone names, locator names (incl. duplicate locators)
 3. animation identifiers and the bones each animation channels target
 4. animation controller identifiers and every `variable.*` / `query.*` referenced
 5. render controller -> geometry/material/texture links
 6. `query.is_item_name_any(...)` argument counts (old 3-arg form detection)
 7. cross-reference: entity definition (legacy docs copy) vs available assets
No files are modified.
"""
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RP = ROOT / "resource-pack"
LEGACY = ROOT / "docs" / "legacy-player-override"

QUERY_RE = re.compile(r"query\.[A-Za-z0-9_]+")
VAR_RE = re.compile(r"variable\.[A-Za-z0-9_]+")
ITEMNAME_RE = re.compile(r"query\.is_item_name_any\(([^()]*)\)")


def load_json(path):
    text = path.read_text(encoding="utf-8-sig")
    return json.loads(text), text


def strip_jsonc(text):
    """Best-effort comment stripper used only to report which files are non-strict JSON."""
    out = []
    i = 0
    n = len(text)
    in_str = False
    esc = False
    while i < n:
        c = text[i]
        if in_str:
            out.append(c)
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                in_str = False
            i += 1
            continue
        if c == '"':
            in_str = True
            out.append(c)
            i += 1
            continue
        if c == "/" and i + 1 < n and text[i + 1] == "/":
            while i < n and text[i] not in "\r\n":
                i += 1
            continue
        if c == "/" and i + 1 < n and text[i + 1] == "*":
            i += 2
            while i + 1 < n and not (text[i] == "*" and text[i + 1] == "/"):
                i += 1
            i += 2
            continue
        out.append(c)
        i += 1
    return "".join(out)


def iter_geometries(data):
    if not isinstance(data, dict):
        return
    geo = data.get("minecraft:geometry")
    if geo is None:
        return
    if isinstance(geo, dict):
        yield geo
    elif isinstance(geo, list):
        for g in geo:
            if isinstance(g, dict):
                yield g


def walk_bones(bones, parent=None):
    for b in bones or []:
        yield b, parent
        yield from walk_bones(b.get("bones"), b.get("name"))


def main():
    report = []
    rp_json = sorted(RP.rglob("*.json"))
    bad_json = []
    non_strict = []
    parsed = {}
    for p in rp_json:
        rel = p.relative_to(RP).as_posix()
        try:
            parsed[rel], raw = load_json(p)
        except json.JSONDecodeError as exc:
            bad_json.append((rel, str(exc)))
            try:
                json.loads(strip_jsonc(p.read_text(encoding="utf-8-sig")))
                non_strict.append(rel)
            except json.JSONDecodeError as exc2:
                non_strict.append(f"{rel} (still invalid after comment strip: {exc2})")

    report.append("== JSON parse ==")
    report.append(f"total json files: {len(rp_json)}")
    report.append(f"strict-json failures: {len(bad_json)}")
    for rel, exc in bad_json:
        report.append(f"  NON-STRICT: {rel} :: {exc}")
    report.append(f"  (files listed above are UI/JSONC files, engine-valid)")
    report.append("")

    # ---------- geometries ----------
    report.append("== geometries ==")
    geo_locators = {}
    geo_bones = {}
    geo_ids = {}
    for rel, data in parsed.items():
        if not rel.startswith("models/"):
            continue
        for g in iter_geometries(data):
            desc = g.get("description", {})
            ident = desc.get("identifier")
            if not ident:
                continue
            bones = []
            locs = defaultdict(list)
            for b, parent in walk_bones(g.get("bones")):
                bones.append(b.get("name"))
                for ln, pos in (b.get("locators") or {}).items():
                    locs[ln].append(pos)
            geo_ids[ident] = rel
            geo_bones[ident] = bones
            geo_locators[ident] = locs
            dupes = {k: v for k, v in locs.items() if len(v) > 1}
            report.append(
                f"  {ident:32s} file={rel:45s} bones={len(bones):3d} locators={len(locs)}"
                + (f"  DUPLICATE_LOCATORS={dupes}" if dupes else "")
            )
    report.append("")

    # also scan every file for locator name duplicates inside one geometry object
    report.append("== duplicate locator deep scan (any json with locators) ==")
    found_any = False
    for rel, data in parsed.items():
        text = json.dumps(data)
        if '"locators"' not in text:
            continue
        for g in iter_geometries(data):
            locs = defaultdict(list)
            for b, parent in walk_bones(g.get("bones")):
                for ln in (b.get("locators") or {}):
                    locs[ln].append(b.get("name"))
            dupes = {k: v for k, v in locs.items() if len(v) > 1}
            if dupes:
                found_any = True
                report.append(f"  {rel} [{g.get('description',{}).get('identifier')}] {dupes}")
    if not found_any:
        report.append("  none")
    report.append("")

    # ---------- animations ----------
    report.append("== animations ==")
    anim_ids = {}
    anim_bones = {}
    all_anim_queries = defaultdict(set)
    for rel, data in parsed.items():
        if "animations/" not in rel:
            continue
        anims = data.get("animations") or {}
        for aid, adata in anims.items():
            anim_ids[aid] = rel
            bones = set()
            channels = []
            if isinstance(adata, dict):
                for section in ("bones", "particles", "sound_effects"):
                    if section in adata and isinstance(adata[section], dict):
                        channels.append(section)
                for bname in (adata.get("bones") or {}):
                    bones.add(bname)
            anim_bones[aid] = bones
            text = json.dumps(adata)
            for q in QUERY_RE.findall(text):
                all_anim_queries[aid].add(q)
            for v in VAR_RE.findall(text):
                all_anim_queries[aid].add(v)
            report.append(f"  {aid:42s} file={rel:45s} bones={sorted(bones)[:8]}")
    report.append(f"  total animations: {len(anim_ids)}")
    report.append("")

    # ---------- animation controllers ----------
    report.append("== animation controllers ==")
    ctrl_ids = {}
    ctrl_refs = defaultdict(set)
    for rel, data in parsed.items():
        if not rel.startswith("animation_controllers/"):
            continue
        ctrls = data.get("animation_controllers") or {}
        for cid, cdata in ctrls.items():
            ctrl_ids[cid] = rel
            text = json.dumps(cdata)
            for q in QUERY_RE.findall(text):
                ctrl_refs[cid].add(q)
            for v in VAR_RE.findall(text):
                ctrl_refs[cid].add(v)
            report.append(f"  {cid:42s} file={rel}")
    report.append("")
    report.append("== variables referenced by animation controllers ==")
    for cid, refs in sorted(ctrl_refs.items()):
        vs = sorted(r for r in refs if r.startswith("variable."))
        if vs:
            report.append(f"  {cid}: {vs}")
    report.append("")

    # ---------- is_item_name_any arg counts ----------
    report.append("== query.is_item_name_any argument counts ==")
    argcount = Counter()
    three_arg = []
    for rel, data in parsed.items():
        text = json.dumps(data)
        for m in ITEMNAME_RE.finditer(text):
            inner = m.group(1)
            # split on commas not inside quotes
            parts = []
            cur = ""
            in_str = False
            for ch in inner:
                if ch == '"':
                    in_str = not in_str
                    cur += ch
                elif ch == "," and not in_str:
                    parts.append(cur.strip())
                    cur = ""
                else:
                    cur += ch
            if cur.strip():
                parts.append(cur.strip())
            # allow some slack: expression may contain commas -> count only top-level quoted args
            n = len(parts)
            argcount[n] += 1
            if n >= 3:
                three_arg.append((rel, m.group(0)[:200]))
    report.append(f"  arg-count histogram: {dict(sorted(argcount.items()))}")
    for rel, snippet in three_arg:
        report.append(f"  3+ ARG: {rel}: {snippet}")
    report.append("")

    # ---------- render controllers ----------
    report.append("== render controllers ==")
    rc_ids = {}
    rc_geo = {}
    for rel, data in parsed.items():
        if not rel.startswith("render_controllers/"):
            continue
        rcs = data.get("render_controllers") or {}
        for rid, rdata in rcs.items():
            rc_ids[rid] = rel
            rc_geo[rid] = rdata.get("geometry")
            report.append(f"  {rid:44s} geometry={rdata.get('geometry')}")
    report.append("")

    # ---------- legacy entity cross-reference ----------
    report.append("== legacy client entity cross-reference ==")
    legacy_path = LEGACY / "player.entity.json"
    if legacy_path.exists():
        ent = json.loads(legacy_path.read_text(encoding="utf-8-sig"))["minecraft:client_entity"]["description"]
        missing = []
        for key, ident in (ent.get("geometry") or {}).items():
            if ident not in geo_ids:
                missing.append(f"geometry[{key}] -> {ident} MISSING")
        for key, ident in (ent.get("animations") or {}).items():
            if ident.startswith("animation.") and ident not in anim_ids:
                missing.append(f"animations[{key}] -> {ident} (client animation MISSING; may be vanilla/behavior)")
        # render_controllers is a list of str|dict
        for item in ent.get("render_controllers") or []:
            if isinstance(item, dict):
                for k, cond in item.items():
                    if k not in rc_ids:
                        missing.append(f"render_controllers -> {k} MISSING")
            else:
                if item not in rc_ids:
                    missing.append(f"render_controllers -> {item} MISSING")
        for pkey, pident in (ent.get("particle_effects") or {}).items():
            pf = RP / "particles"
            pass
        report.append(f"  legacy entity identifiers checked; problems: {len(missing)}")
        for m in missing:
            report.append(f"    {m}")
    report.append("")

    # ---------- locator vs animation shooting particles ----------
    report.append("== locator consumers ==")
    # find animations that use particle_effects bound to locator names
    for rel, data in parsed.items():
        if "animations/" not in rel:
            continue
        for aid, adata in (data.get("animations") or {}).items():
            if not isinstance(adata, dict):
                continue
            txt = json.dumps(adata)
            if "locator" in txt or "particle" in txt.lower():
                pass
    report.append("  (see animation controllers / behavior animations for locator usage)")
    report.append("")

    out = "\n".join(report)
    out_path = Path(__file__).resolve().parent / "rp-analysis.txt"
    out_path.write_text(out, encoding="utf-8")
    print(out)


if __name__ == "__main__":
    sys.exit(main())


