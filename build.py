#!/usr/bin/env python3
"""
Build & converter script for Saya no Uta (Ponscripter) -> Mobile Web (SPA + PWA)

Usage:
  1) Only convert script (generates dist/story.json):
     python3 build.py --script-only --game-dir ./downloads

  2) Full build on your PC (converts script + optimizes assets + builds saya-assets.zip):
     python3 build.py --game-dir "C:/caminho/SekaiVN - Saya no Uta [BR - V3.0]"

  3) Full build converting audio to mp3 (better iOS Safari compatibility) & video to mp4:
     python3 build.py --game-dir "C:/caminho/SekaiVN - Saya no Uta [BR - V3.0]" --convert-audio mp3 --convert-video
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import zipfile
from pathlib import Path
from typing import Any

ASSET_DIRS = {"cg", "data", "system", "fonts", "sound", "voice", "mpeg"}
SKIP_EXTS = {".exe", ".ico", ".sfl", ".utf", ".txt", ".bat", ".sh"}
SKIP_DIRS = {"ost", "trailer"}


def norm_path(p: str, audio_ext: str | None = None, video_ext: str | None = None) -> str:
    p = p.strip().strip('"').replace("\\", "/").lstrip("./")
    p = p.lower()
    # Original 01.utf points 15 channel-1 SFX/background voices to sound/<n>/...
    # but those files actually live inside voice/<n>/...
    p = re.sub(r"^sound/(\d+)/", r"voice/\1/", p)
    if audio_ext and p.endswith(".ogg"):
        p = p[:-4] + f".{audio_ext}"
    if video_ext and p.endswith(".mpg"):
        p = p[:-4] + f".{video_ext}"
    return p


def strip_ns_tags(raw: str) -> str:
    """Removes Ponscripter image tag prefix like ':a;' or ':a/2,0,3;'."""
    raw = raw.strip().strip('"')
    if raw.startswith(":"):
        semi = raw.find(";")
        if semi != -1:
            return raw[semi + 1 :]
    return raw


def parse_sfl_loops(sound_dir: Path) -> dict[str, dict[str, int]]:
    """
    Reads exact loop start/end sample markers from Sony Sound Forge RIFF/SFPL .sfl files.
    Returns { 's02': {'start': ..., 'end': ..., 'sample_rate': 44100}, ... }
    """
    loops: dict[str, dict[str, int]] = {}
    if not sound_dir.is_dir():
        return loops
    for f in sorted(sound_dir.glob("*.sfl")):
        try:
            data = f.read_bytes()
            if len(data) < 12 or data[:4] != b"RIFF" or data[8:12] != b"SFPL":
                continue
            cues: list[int] = []
            pos = 12
            while pos + 8 <= len(data):
                cid = data[pos:pos + 4]
                csz = struct.unpack_from("<I", data, pos + 4)[0]
                cbody = data[pos + 8:pos + 8 + csz]
                if cid == b"cue " and len(cbody) >= 4:
                    count = struct.unpack_from("<I", cbody, 0)[0]
                    for i in range(count):
                        off = 4 + i * 24
                        if off + 24 <= len(cbody):
                            cues.append(struct.unpack_from("<I", cbody, off + 20)[0])
                pos += 8 + csz + (csz & 1)
            if len(cues) < 2:
                continue
            start, end = min(cues), max(cues)
            sr = 44100
            markers = re.findall(rb"Marker\s+(\d+):(\d+):(\d+\.\d+)", data)
            if markers and end > 0:
                secs = [int(h) * 3600 + int(mi) * 60 + float(se) for h, mi, se in markers]
                est_sr = round(end / max(secs))
                if 43500 <= est_sr <= 44500:
                    sr = 44100
                elif 47500 <= est_sr <= 48500:
                    sr = 48000
            key = f.name.replace(".ogg.sfl", "").replace(".sfl", "").lower()
            loops[key] = {"start": int(start), "end": int(end), "sample_rate": int(sr)}
        except Exception:
            continue
    return loops


def parse_aliases(text0: str) -> tuple[dict[str, str], dict[str, int]]:
    str_aliases: dict[str, str] = {}
    num_aliases: dict[str, int] = {}
    for line in text0.splitlines():
        s = line.strip()
        m_str = re.match(r'^stralias\s+([a-zA-Z0-9_]+)\s*,\s*"([^"]+)"', s, re.I)
        if m_str:
            str_aliases[m_str.group(1).lower()] = m_str.group(2)
            continue
        m_num = re.match(r"^numalias\s+([a-zA-Z0-9_]+)\s*,\s*(\d+)", s, re.I)
        if m_num:
            num_aliases[m_num.group(1).lower()] = int(m_num.group(2))
    return str_aliases, num_aliases


def split_colon_outside_quotes(line: str) -> list[str]:
    parts: list[str] = []
    cur: list[str] = []
    in_q = False
    for ch in line:
        if ch == '"':
            in_q = not in_q
            cur.append(ch)
        elif ch == ":" and not in_q:
            seg = "".join(cur).strip()
            if seg:
                parts.append(seg)
            cur = []
        else:
            cur.append(ch)
    seg = "".join(cur).strip()
    if seg:
        parts.append(seg)
    return parts


def parse_condition(expr: str) -> dict[str, Any] | None:
    expr = expr.strip()
    m = re.match(r"^%([a-zA-Z0-9_]+)\s*(<>|!=|=|<=|>=|<|>)\s*(-?\d+)$", expr)
    if not m:
        return None
    op = m.group(2)
    if op == "<>":
        op = "!="
    return {"var": m.group(1).lower(), "op": op, "val": int(m.group(3))}


def parse_single_cmd(
    stmt: str,
    str_aliases: dict[str, str],
    audio_ext: str | None = None,
    video_ext: str | None = None,
) -> list[dict[str, Any]]:
    s = stmt.strip()
    if not s or s.startswith(";"):
        return []

    # Handle conditional prefix: if %var=val <rest>
    if s.lower().startswith("if "):
        m = re.match(r"^if\s+(%[a-zA-Z0-9_]+\s*(?:<>|!=|=|<=|>=|<|>)\s*-?\d+)\s+(.+)$", s, re.I)
        if m:
            cond = parse_condition(m.group(1))
            rest = m.group(2).strip()
            sub_cmds: list[dict[str, Any]] = []
            for part in split_colon_outside_quotes(rest):
                sub_cmds.extend(parse_single_cmd(part, str_aliases, audio_ext, video_ext))
            if cond and sub_cmds:
                return [{"type": "if", "cond": cond, "then": sub_cmds}]
        return []

    # Text line starting with ^ (splits inline '@' and '\\' click-waits into separate commands)
    if s.startswith("^"):
        raw = s[1:]
        parts = re.split(r"([@\\])", raw)
        out = []
        i = 0
        last_delim = ""
        while i < len(parts):
            chunk = parts[i]
            delim = parts[i + 1] if i + 1 < len(parts) else ""
            last_delim = delim or last_delim
            i += 2
            if delim == "\\":
                if chunk:
                    out.append({"type": "text", "text": chunk, "wait": True, "clear": True})
                elif out:
                    out[-1]["wait"] = True
                    out[-1]["clear"] = True
            elif delim == "@":
                if chunk:
                    out.append({"type": "text", "text": chunk, "wait": True, "clear": False})
                elif out:
                    out[-1]["wait"] = True
            elif chunk:
                out.append({"type": "text", "text": chunk, "wait": False, "clear": False})
        return out if out else [{"type": "text", "text": raw, "wait": False, "clear": False}]

    low = s.lower()

    if low == "br":
        return [{"type": "br"}]

    if low == "mp3stop" or low == "bgmstop":
        return [{"type": "bgm_stop"}]

    if low.startswith("mp3loop ") or low.startswith("mp3 "):
        tok = s.split(None, 1)[1].strip().strip('"').lower()
        target = str_aliases.get(tok, tok)
        return [{"type": "bgm", "src": norm_path(target, audio_ext=audio_ext), "loop": low.startswith("mp3loop ")}]

    if low.startswith("dwaveloop "):
        m = re.match(r'^dwaveloop\s+(\d+)\s*,\s*"([^"]+)"', s, re.I)
        if m:
            return [{
                "type": "sfx",
                "channel": int(m.group(1)),
                "src": norm_path(m.group(2), audio_ext=audio_ext),
                "loop": True,
            }]
        return []

    if low.startswith("dwave "):
        m = re.match(r'^dwave\s+(\d+)\s*,\s*"([^"]+)"', s, re.I)
        if m:
            ch = int(m.group(1))
            src = norm_path(m.group(2), audio_ext=audio_ext)
            kind = "voice" if src.startswith("voice/") else "sfx"
            return [{"type": kind, "channel": ch, "src": src, "loop": False}]
        return []

    if low.startswith("dwavestop "):
        m = re.match(r"^dwavestop\s+(\d+)", s, re.I)
        if m:
            return [{"type": "audio_stop", "channel": int(m.group(1))}]
        return []

    if low.startswith("bg "):
        rest = s[3:].strip()
        if rest.lower().startswith("black") or rest.lower().startswith("#000000"):
            parts = rest.split(",")
            eff_id = int(parts[1]) if len(parts) >= 2 and parts[1].strip().isdigit() else 10
            if eff_id == 1:
                return [{"type": "bg", "src": "black", "effect": "cut", "dur": 0}]
            dur = int(parts[2]) if len(parts) >= 3 and parts[2].strip().isdigit() else 500
            return [{"type": "bg", "src": "black", "effect": "fade", "dur": dur}]
        if rest.lower().startswith("white") or rest.lower().startswith("#ffffff"):
            parts = rest.split(",")
            eff_id = int(parts[1]) if len(parts) >= 2 and parts[1].strip().isdigit() else 10
            if eff_id == 1:
                return [{"type": "bg", "src": "white", "effect": "cut", "dur": 0}]
            dur = int(parts[2]) if len(parts) >= 3 and parts[2].strip().isdigit() else 500
            return [{"type": "bg", "src": "white", "effect": "fade", "dur": dur}]
        m_hex = re.match(r"^(#[0-9a-fA-F]{6})(?:\s*,\s*(\d+))?(?:\s*,\s*(\d+))?", rest)
        if m_hex:
            # Solid colour background, e.g. `bg #ff0000,1` (01.utf:1852)
            color = m_hex.group(1).lower()
            eff_id = int(m_hex.group(2)) if m_hex.group(2) else 10
            if eff_id == 1:
                return [{"type": "bg", "src": color, "effect": "cut", "dur": 0}]
            dur = int(m_hex.group(3)) if m_hex.group(3) else 500
            return [{"type": "bg", "src": color, "effect": "fade", "dur": dur}]
        m = re.match(r'^"([^"]+)"(?:\s*,\s*(\d+))?(?:\s*,\s*(\d+))?', rest)
        if m:
            src = norm_path(strip_ns_tags(m.group(1)))
            eff_id = int(m.group(2)) if m.group(2) else 10
            if eff_id == 1:
                return [{"type": "bg", "src": src, "effect": "cut", "dur": 0}]
            dur = int(m.group(3)) if m.group(3) else (2000 if eff_id == 11 else 500)
            return [{"type": "bg", "src": src, "effect": "cloud" if eff_id == 11 else "fade", "dur": dur}]
        return []

    if low.startswith("ld "):
        m = re.match(r'^ld\s+([lcr])\s*,\s*"([^"]+)"(?:\s*,\s*(\d+))?', s, re.I)
        if m:
            pos = m.group(1).lower()
            src = norm_path(strip_ns_tags(m.group(2)))
            eff_id = int(m.group(3)) if m.group(3) else 10
            cmd = {"type": "ld", "pos": pos, "src": src}
            if eff_id == 1:
                cmd["dur"] = 0
            return [cmd]
        return []

    if low.startswith("cl "):
        m = re.match(r"^cl\s+([lcra])", s, re.I)
        if m:
            return [{"type": "cl", "pos": m.group(1).lower()}]
        return []

    if low.startswith("lsp "):
        m = re.match(r'^lsp\s+(\d+)\s*,\s*"([^"]+)"\s*,\s*(-?\d+)\s*,\s*(-?\d+)(?:\s*,\s*(\d+))?', s, re.I)
        if m:
            sid = int(m.group(1))
            val = m.group(2)
            x = int(m.group(3))
            y = int(m.group(4))
            alpha = int(m.group(5)) if m.group(5) is not None else 255
            if val.startswith(":s"):
                # Overlay text like ":s#ffffff^Eu não sou maluco."
                caret = val.find("^")
                txt = val[caret + 1 :] if caret != -1 else val
                color_m = re.search(r"#[0-9a-fA-F]{6}", val)
                color = color_m.group(0) if color_m else "#ffffff"
                return [{"type": "overlay_text", "id": sid, "text": txt, "color": color, "x": x, "y": y}]
            src = norm_path(strip_ns_tags(val))
            cmd = {"type": "lsp", "id": sid, "src": src, "x": x, "y": y}
            if alpha < 255:
                cmd["alpha"] = max(0, min(255, alpha))
            return [cmd]
        return []

    if low.startswith("msp "):
        m = re.match(r"^msp\s+(\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)", s, re.I)
        if m:
            return [{"type": "msp", "id": int(m.group(1)), "dx": int(m.group(2)), "dy": int(m.group(3))}]
        return []

    if low.startswith("csp "):
        m = re.match(r"^csp\s+(-?\d+)", s, re.I)
        if m:
            return [{"type": "csp", "id": int(m.group(1))}]
        return []

    if low.startswith("gosub "):
        m = re.match(r"^gosub\s+\*([a-zA-Z0-9_]+)", s, re.I)
        if m:
            return [{"type": "gosub", "target": m.group(1).lower()}]
        return []

    if low.startswith("goto "):
        m = re.match(r"^goto\s+\*([a-zA-Z0-9_]+)", s, re.I)
        if m:
            return [{"type": "goto", "target": m.group(1).lower()}]
        return []

    if low.startswith("mov "):
        m = re.match(r"^mov\s+%([a-zA-Z0-9_]+)\s*,\s*(-?\d+)", s, re.I)
        if m:
            return [{"type": "mov", "var": m.group(1).lower(), "val": int(m.group(2))}]
        return []

    if low.startswith("delay ") or low.startswith("wait "):
        parts = s.split()
        ms = int(parts[1]) if len(parts) >= 2 and parts[1].isdigit() else 500
        return [{"type": "wait", "ms": ms}]

    if low == "reset":
        return [{"type": "reset"}]

    if low == "textoff":
        return [{"type": "text_vis", "show": False}]

    if low == "texton":
        return [{"type": "text_vis", "show": True}]

    if low == "skipoff":
        return [{"type": "skip_off"}]

    if low.startswith("print"):
        return []

    return []


def parse_script_01(
    text1: str,
    str_aliases: dict[str, str],
    audio_ext: str | None = None,
    video_ext: str | None = None,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    lines = text1.splitlines()
    commands: list[dict[str, Any]] = []
    labels: dict[str, int] = {}

    i = 0
    while i < len(lines):
        raw = lines[i]
        s = raw.strip()
        i += 1
        if not s or s.startswith(";"):
            continue

        # Label
        if s.startswith("*"):
            lbl = s[1:].strip().lower()
            labels[lbl] = len(commands)

            # Special handling for Saya no Uta's 2 custom sprite choice menus
            if lbl in ("select_01", "select_02"):
                options: list[dict[str, str]] = []
                # Scan forward to extract labels and targets
                scan = i
                texts: list[str] = []
                targets: list[str] = []
                while scan < len(lines):
                    sl = lines[scan].strip()
                    if re.match(r"^lsp\s+9[56]\s*,", sl, re.I):
                        m = re.search(r'\^([^"]+)"', sl)
                        if m:
                            texts.append(m.group(1).strip())
                    m_gt = re.match(r"^if\s+%111=(\d+).*goto\s+\*([a-zA-Z0-9_]+)", sl, re.I)
                    if m_gt:
                        targets.append(m_gt.group(2).lower())
                    if sl.startswith("*parting_end") or sl.startswith("*blossoming"):
                        break
                    scan += 1
                for t_text, t_target in zip(texts, targets):
                    options.append({"text": t_text, "target": t_target})
                commands.append({"type": "choice", "id": lbl, "options": options})
                i = scan
            continue

        # Ponscripter `for %v=a to b [step n]` ... `next` loops: unroll the body N times.
        # (Only 01.utf:11142 uses it: 10x `msp 185,-80,0` panning a wide CG.)
        m_for = re.match(r"^for\s+%[a-zA-Z0-9_]+\s*=\s*(-?\d+)\s+to\s+(-?\d+)(?:\s+step\s+(-?\d+))?\s*$", s, re.I)
        if m_for:
            start, stop = int(m_for.group(1)), int(m_for.group(2))
            step = int(m_for.group(3)) if m_for.group(3) else 1
            body: list[str] = []
            while i < len(lines) and lines[i].strip().lower() != "next":
                body.append(lines[i].strip())
                i += 1
            i += 1  # skip `next`
            iterations = len(range(start, stop + (1 if step > 0 else -1), step)) if step else 1
            for _ in range(max(0, iterations)):
                for b in body:
                    if not b or b.startswith(";"):
                        continue
                    for part in split_colon_outside_quotes(b):
                        commands.extend(parse_single_cmd(part, str_aliases, audio_ext, video_ext))
            continue

        # Standalone text line (sometimes missing ^ after wrapping)
        if s.startswith("^"):
            commands.extend(parse_single_cmd(s, str_aliases, audio_ext, video_ext))
            continue

        parts = split_colon_outside_quotes(s)
        for p in parts:
            commands.extend(parse_single_cmd(p, str_aliases, audio_ext, video_ext))

    return commands, labels


def build_story_json(
    game_dir: Path,
    out_path: Path,
    audio_ext: str | None = None,
    video_ext: str | None = None,
) -> dict[str, Any]:
    p0 = game_dir / "00.utf"
    p1 = game_dir / "01.utf"
    if not p0.is_file() or not p1.is_file():
        raise FileNotFoundError(f"00.utf e 01.utf precisam estar em: {game_dir}")

    t0 = p0.read_text(encoding="utf-8-sig", errors="replace")
    t1 = p1.read_text(encoding="utf-8-sig", errors="replace")

    str_aliases, num_aliases = parse_aliases(t0)
    commands, labels = parse_script_01(t1, str_aliases, audio_ext=audio_ext, video_ext=video_ext)
    loops = parse_sfl_loops(game_dir / "sound")

    # Collect unique referenced assets for diagnostics & gallery/OST
    bgms = sorted({
        norm_path(v, audio_ext=audio_ext)
        for k, v in str_aliases.items()
    })

    def _walk(lst):
        for _c in lst:
            yield _c
            if _c.get("type") == "if":
                yield from _walk(_c.get("then", []))

    referenced_cgs = sorted({
        cmd["src"]
        for cmd in _walk(commands)
        if cmd["type"] == "bg" and cmd["src"] not in ("black", "white") and not cmd["src"].startswith("#")
    })
    referenced_audio = sorted({
        cmd["src"]
        for cmd in _walk(commands)
        if cmd["type"] in ("bgm", "sfx", "voice")
    })

    story = {
        "meta": {
            "title": "Saya no Uta",
            "edition": "PT-BR (Web Port)",
            "resolution": [800, 600],
            "audioExt": audio_ext or "ogg",
            "videoExt": video_ext or "mpg",
            "stats": {
                "commands": len(commands),
                "labels": len(labels),
                "choices": sum(1 for c in commands if c["type"] == "choice"),
                "textLines": sum(1 for c in commands if c["type"] == "text"),
                "cgs": len(referenced_cgs),
                "audioFiles": len(referenced_audio),
            },
        },
        "aliases": {k: norm_path(v, audio_ext=audio_ext) for k, v in str_aliases.items()},
        "loops": loops,
        "ost": bgms,
        "cgGallery": [c for c in referenced_cgs if not c.endswith("_a.jpg")],
        "labels": labels,
        "commands": commands,
    }

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(story, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return story


def has_ffmpeg() -> bool:
    return shutil.which("ffmpeg") is not None


def build_assets_zip(
    game_dir: Path,
    zip_out: Path,
    convert_audio: str | None = None,
    convert_video: bool = False,
) -> None:
    if (convert_audio or convert_video) and not has_ffmpeg():
        print("[AVISO] ffmpeg não encontrado no PATH; copiando arquivos originais sem converter.")
        convert_audio = None
        convert_video = False

    tmp_dir = zip_out.parent / "_assets_staging"
    if tmp_dir.exists():
        shutil.rmtree(tmp_dir)
    tmp_dir.mkdir(parents=True, exist_ok=True)

    count = 0
    for root, dirs, files in os.walk(game_dir):
        rel_root = Path(root).relative_to(game_dir)
        parts = [p.lower() for p in rel_root.parts]
        if not parts:
            # Filter top-level dirs
            dirs[:] = [d for d in dirs if d.lower() in ASSET_DIRS]
            continue
        if parts[0] in SKIP_DIRS or parts[0] not in ASSET_DIRS:
            continue

        for fname in files:
            src = Path(root) / fname
            ext = src.suffix.lower()
            if ext in SKIP_EXTS:
                continue

            rel_norm = norm_path(str(rel_root / fname))
            dst = tmp_dir / rel_norm
            dst.parent.mkdir(parents=True, exist_ok=True)

            if convert_audio and ext == ".ogg":
                dst = dst.with_suffix(f".{convert_audio}")
                cmd = ["ffmpeg", "-y", "-i", str(src), "-vn"]
                if convert_audio == "mp3":
                    cmd += ["-codec:a", "libmp3lame", "-qscale:a", "4"]
                else:
                    cmd += ["-codec:a", "aac", "-b:a", "128k"]
                cmd.append(str(dst))
                subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
            elif convert_video and ext == ".mpg":
                dst = dst.with_suffix(".mp4")
                cmd = [
                    "ffmpeg", "-y", "-i", str(src),
                    "-c:v", "libx264", "-preset", "fast", "-crf", "23",
                    "-c:a", "aac", "-movflags", "+faststart",
                    str(dst),
                ]
                subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
            else:
                shutil.copy2(src, dst)

            count += 1
            if count % 100 == 0:
                print(f"  Processados {count} assets...")

    print(f"Compactando {count} arquivos em {zip_out}...")
    with zipfile.ZipFile(zip_out, "w", compression=zipfile.ZIP_STORED) as zf:
        for file_path in sorted(tmp_dir.rglob("*")):
            if file_path.is_file():
                arcname = file_path.relative_to(tmp_dir).as_posix()
                zf.write(file_path, arcname)

    shutil.rmtree(tmp_dir)
    size_mb = zip_out.stat().st_size / (1024 * 1024)
    print(f"Pronto! {zip_out} ({size_mb:.1f} MB)")



def build_pwa_icons(game_dir: Path, dist_dir: Path) -> None:
    icons_dir = dist_dir / "icons"
    icons_dir.mkdir(parents=True, exist_ok=True)
    sizes = [192, 512]
    existing_all = all((icons_dir / f"icon-{sz}.png").is_file() for sz in sizes)
    src_icon = game_dir / "icon.png"
    if existing_all:
        print("Ícones PWA existentes preservados (icon-192.png e icon-512.png)")
    elif src_icon.is_file():
        try:
            from PIL import Image
            img = Image.open(src_icon).convert("RGB")
            for sz in sizes:
                img.resize((sz, sz), Image.LANCZOS).save(
                    icons_dir / f"icon-{sz}.png", optimize=True, compress_level=9
                )
            print("Ícones PWA gerados (192x192 e 512x512) a partir de icon.png")
        except Exception:
            for sz in sizes:
                shutil.copy2(src_icon, icons_dir / f"icon-{sz}.png")
            print("icon.png copiado para dist/icons/ (instale Pillow para redimensionar automaticamente)")
    else:
        return

    manifest_path = dist_dir / "manifest.json"
    if manifest_path.is_file():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["icons"] = [
            {"src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png"},
            {"src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png"},
        ]
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")


ENC_MAGIC = b"SAYAE001"
ENC_CHUNK_SIZE = 4 * 1024 * 1024  # 4 MB por bloco


def encrypt_assets_zip(
    zip_path: Path,
    enc_out: Path,
    key_out: Path,
    rotate_key: bool = False,
) -> str:
    """Encrypts zip_path -> enc_out using chunked AES-256-GCM (format SAYAE001)."""
    import os
    import struct
    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    except ImportError as exc:
        raise RuntimeError(
            "Biblioteca 'cryptography' não instalada. Rode: pip install cryptography"
        ) from exc

    if key_out.is_file() and not rotate_key:
        key_hex = key_out.read_text(encoding="utf-8").strip().lower()
        if len(key_hex) != 64:
            raise ValueError(f"Chave inválida em {key_out} (esperado 64 chars hex).")
        key = bytes.fromhex(key_hex)
        print(f"[ENC] Reutilizando chave existente: {key_out}")
    else:
        key = os.urandom(32)
        key_hex = key.hex()
        key_out.write_text(key_hex + "\n", encoding="utf-8")
        print(f"[ENC] Nova chave AES-256 salva em: {key_out} (NAO suba no Git!)")

    aesgcm = AESGCM(key)
    chunk_idx = 0
    print(f"[ENC] Encriptando {zip_path} -> {enc_out} (AES-256-GCM em blocos de 4 MB)...")
    with zip_path.open("rb") as fin, enc_out.open("wb") as fout:
        fout.write(ENC_MAGIC)
        fout.write(struct.pack(">I", ENC_CHUNK_SIZE))
        while True:
            plain = fin.read(ENC_CHUNK_SIZE)
            if not plain:
                break
            iv = os.urandom(12)
            aad = struct.pack(">I", chunk_idx)
            ct = aesgcm.encrypt(iv, plain, aad)
            fout.write(iv)
            fout.write(struct.pack(">I", len(ct)))
            fout.write(ct)
            chunk_idx += 1

    size_mb = enc_out.stat().st_size / (1024 * 1024)
    print(f"[OK] Pacote encriptado: {enc_out} ({size_mb:.1f} MB, {chunk_idx} blocos)")
    return key_hex


def update_dist_config(dist_dir: Path, asset_url: str, encrypted: bool) -> None:
    cfg_path = dist_dir / "config.json"
    cfg = {}
    if cfg_path.is_file():
        try:
            cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        except Exception:
            cfg = {}
    cfg["title"] = cfg.get("title") or "Saya no Uta"
    cfg["zipUrl"] = asset_url.strip()
    cfg["encrypted"] = bool(encrypted)
    cfg["useProxy"] = "github.com/" in cfg["zipUrl"]
    cfg_path.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[OK] dist/config.json atualizado (url={cfg['zipUrl']}, encrypted={cfg['encrypted']})")



def _minify_css_py(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"\s+", " ", text)
    text = re.sub(r"\s*([{}:;,>])\s*", r"\1", text)
    text = text.replace(";}", "}")
    return text.strip()


def _minify_html_py(text: str) -> str:
    # Keep <script> and <style> contents untouched when stripping HTML comments/whitespace
    parts = re.split(r"(<script\b[^>]*>.*?</script>|<style\b[^>]*>.*?</style>)", text, flags=re.I | re.S)
    out = []
    for i, part in enumerate(parts):
        if i % 2 == 1:
            out.append(part)
        else:
            part = re.sub(r"<!--.*?-->", "", part, flags=re.S)
            part = re.sub(r">\s+<", "><", part)
            out.append(part.strip())
    return "".join(out)


def minify_dist_dir(dist_dir: Path, out_dir: Path) -> None:
    if out_dir.exists():
        shutil.rmtree(out_dir)
    shutil.copytree(dist_dir, out_dir)

    has_npx = shutil.which("npx") is not None
    orig_bytes = 0
    min_bytes = 0

    for fp in sorted(out_dir.rglob("*")):
        if not fp.is_file():
            continue
        ext = fp.suffix.lower()
        before = fp.stat().st_size

        if ext in (".js", ".css") and has_npx:
            try:
                cmd = [
                    "npx", "--yes", "esbuild", str(fp),
                    "--minify", "--allow-overwrite", f"--outfile={fp}",
                ]
                if ext == ".js":
                    cmd.append("--target=es2020")
                subprocess.run(
                    cmd,
                    check=True,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    shell=(sys.platform == "win32"),
                )
            except Exception:
                if ext == ".css":
                    fp.write_text(_minify_css_py(fp.read_text(encoding="utf-8")), encoding="utf-8")
        elif ext == ".css":
            fp.write_text(_minify_css_py(fp.read_text(encoding="utf-8")), encoding="utf-8")
        elif ext == ".html":
            fp.write_text(_minify_html_py(fp.read_text(encoding="utf-8")), encoding="utf-8")
        elif ext == ".json":
            try:
                data = json.loads(fp.read_text(encoding="utf-8"))
                fp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            except Exception:
                pass
        else:
            continue

        after = fp.stat().st_size
        orig_bytes += before
        min_bytes += after

    if orig_bytes > 0:
        saved_pct = (1.0 - (min_bytes / orig_bytes)) * 100.0
        print(
            f"[MIN] {out_dir} pronto: {orig_bytes/1024:.1f} KB -> {min_bytes/1024:.1f} KB "
            f"(-{saved_pct:.1f}%)"
        )
    else:
        print(f"[MIN] {out_dir} pronto.")


BOOT_FILES = [
    "cg/media_a.jpg",
    "cg/media_b.jpg",
    "cg/winki.png",
    "cg/fiction.jpg",
    "cg/menu/title_back01.png",
    "cg/menu/title01.png",
    "cg/menu/title02.png",
    "cg/menu/title2.png",
    "sound/se_ch_warning.ogg",
    "sound/se_ch_click.ogg",
    "sound/se_ch_out.ogg",
    "data/f05.png",
    "data/f03.png",
    "fonts/sazanamigothic-cyrillic.ttf",
    "fonts/dejavusanscondensed-oblique.ttf",
]


def build_boot_zip(game_dir: Path, boot_out: Path, convert_audio: str | None = None) -> int:
    """Packs only the tiny startup warning/logo/title assets for instant loading via Cloudflare KV."""
    # Case-insensitive index of available files inside cg/ and sound/
    file_index: dict[str, Path] = {}
    for top in ("cg", "sound", "data", "fonts"):
        sub = game_dir / top
        if not sub.is_dir():
            continue
        for f in sub.rglob("*"):
            if f.is_file():
                rel = f.relative_to(game_dir).as_posix().lower()
                file_index[rel] = f

    if not file_index:
        return 0

    boot_out.parent.mkdir(parents=True, exist_ok=True)
    tmp_dir = boot_out.parent / ".tmp_boot_conv"
    added = 0
    try:
        with zipfile.ZipFile(boot_out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
            for rel in BOOT_FILES:
                src = file_index.get(rel.lower())
                if not src:
                    continue
                arcname = rel.lower()
                if convert_audio and arcname.endswith(".ogg"):
                    tmp_dir.mkdir(parents=True, exist_ok=True)
                    out_audio = tmp_dir / (Path(arcname).stem + f".{convert_audio}")
                    codec = "libmp3lame" if convert_audio == "mp3" else "aac"
                    res = subprocess.run(
                        ["ffmpeg", "-y", "-i", str(src), "-vn", "-c:a", codec, "-b:a", "128k", str(out_audio)],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )
                    if res.returncode == 0 and out_audio.is_file():
                        zf.write(out_audio, arcname=arcname[:-4] + f".{convert_audio}")
                        added += 1
                        continue
                zf.write(src, arcname=arcname)
                added += 1
    finally:
        if tmp_dir.exists():
            shutil.rmtree(tmp_dir, ignore_errors=True)

    if added == 0:
        if boot_out.exists():
            boot_out.unlink()
        return 0

    size_mb = boot_out.stat().st_size / (1024 * 1024)
    if size_mb > 24.0:
        print(f"[AVISO] {boot_out.name} ficou com {size_mb:.1f} MB (perto do limite de 25 MB do Cloudflare KV).")
    else:
        print(f"[BOOT] {boot_out} criado ({added} arquivos, {boot_out.stat().st_size / 1024:.1f} KB)")
    return added


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Saya no Uta Web Port")
    parser.add_argument("--game-dir", required=True, help="Pasta raiz do jogo (onde ficam 00.utf e 01.utf)")
    parser.add_argument("--dist-dir", default="dist", help="Pasta de saída do site estático (padrão: dist)")
    parser.add_argument("--zip-out", default="saya-assets.zip", help="Nome do zip de assets gerado")
    parser.add_argument("--boot-out", default="", help="Gera zip mínimo (avisos/logos/título) p/ Cloudflare KV")
    parser.add_argument("--script-only", action="store_true", help="Apenas converte 00.utf e 01.utf para dist/story.json")
    parser.add_argument("--convert-audio", choices=["mp3", "m4a"], default=None, help="Converte .ogg para mp3 ou m4a (precisa ffmpeg)")
    parser.add_argument("--convert-video", action="store_true", help="Converte .mpg para .mp4 H.264 (precisa ffmpeg)")
    parser.add_argument("--encrypt", action="store_true", help="Encripta o .zip em formato SAYAE001 (AES-256-GCM)")
    parser.add_argument("--enc-out", default="saya-assets.zip.enc", help="Caminho de saída do arquivo encriptado")
    parser.add_argument("--key-out", default="saya-asset.key", help="Caminho da chave AES-256 (hex)")
    parser.add_argument("--rotate-key", action="store_true", help="Gera uma nova chave mesmo se saya-asset.key existir")
    parser.add_argument("--asset-url", default="", help="URL automática gravada em dist/config.json (ex: GitHub Release)")
    parser.add_argument("--minify", action="store_true", help="Minifica JS/CSS/HTML/JSON em --minify-out para deploy")
    parser.add_argument("--minify-out", default="dist-min", help="Pasta de saída minificada (padrão: dist-min)")
    args = parser.parse_args()

    game_dir = Path(args.game_dir)
    dist_dir = Path(args.dist_dir)
    story = build_story_json(
        game_dir,
        dist_dir / "story.json",
        audio_ext=args.convert_audio,
        video_ext="mp4" if args.convert_video else None,
    )
    print("story.json gerado:", json.dumps(story["meta"]["stats"], ensure_ascii=False))

    build_pwa_icons(game_dir, dist_dir)

    if args.boot_out:
        build_boot_zip(game_dir, Path(args.boot_out), convert_audio=args.convert_audio)

    zip_path = Path(args.zip_out)
    if not args.script_only:
        build_assets_zip(
            game_dir,
            zip_path,
            convert_audio=args.convert_audio,
            convert_video=args.convert_video,
        )

    if args.encrypt:
        if not zip_path.is_file():
            raise FileNotFoundError(f"Arquivo zip não encontrado para encriptar: {zip_path}")
        encrypt_assets_zip(
            zip_path,
            Path(args.enc_out),
            Path(args.key_out),
            rotate_key=args.rotate_key,
        )

    if args.asset_url:
        update_dist_config(dist_dir, args.asset_url, encrypted=bool(args.encrypt or args.asset_url.lower().endswith(".enc")))

    if args.minify:
        minify_dist_dir(dist_dir, Path(args.minify_out))


if __name__ == "__main__":
    main()
