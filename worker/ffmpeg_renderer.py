"""
Ramayana Video Automation Studio — Python + FFmpeg Video Renderer

Reproduces the DaVinci Resolve timeline template locally using FFmpeg & FFprobe:
  - Intro video (STATIC/intro/intro.mp4) plays once at [0, D_intro]
  - Main image (INCOMING/<project>/image.*) plays immediately after intro: [D_intro, D_main_audio]
  - Main audio (INCOMING/<project>/main_audio.*) starts at 00:00 and ends at D_main_audio
  - Layer audio (LAYER/layer_audio.*) starts at D_intro, stretched (pitch-preserved) to D_image,
    with configurable volume and optional fade-in/fade-out; never heard in intro or outro
  - Layer video (LAYER/layer_video.*) starts at D_intro, looped & trimmed precisely to D_image,
    with configurable scale, position, blend mode, and opacity; never shown in intro or outro
  - Subtitles (INCOMING/<project>/subtitles.srt) start at 00:00 and end by D_main_audio
  - Outro video (STATIC/outro/outro1.mp4) starts immediately at D_main_audio and is silent
"""

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from srt_utils import SrtCue, parse_and_validate_srt  # noqa: E402
from timeline_math import compute_timeline_plan  # noqa: E402


def find_ffmpeg_binaries() -> Tuple[str, str]:
    env_ff = os.environ.get("FFMPEG_PATH", "").strip()
    env_fp = os.environ.get("FFPROBE_PATH", "").strip()
    if env_ff and Path(env_ff).exists() and env_fp and Path(env_fp).exists():
        return env_ff, env_fp

    which_ff = shutil.which("ffmpeg")
    which_fp = shutil.which("ffprobe")
    if which_ff and which_fp:
        return which_ff, which_fp

    # Check common Windows install locations including WinGet Gyan.FFmpeg
    candidates: List[Path] = []
    local_app = os.environ.get("LOCALAPPDATA", "")
    if local_app:
        winget_pkgs = Path(local_app) / "Microsoft" / "WinGet" / "Packages"
        if winget_pkgs.exists():
            candidates.extend(winget_pkgs.glob("Gyan.FFmpeg*/**/bin/ffmpeg.exe"))
        winget_links = Path(local_app) / "Microsoft" / "WinGet" / "Links" / "ffmpeg.exe"
        if winget_links.exists():
            candidates.append(winget_links)

    for fixed in [
        Path(r"C:\ffmpeg\bin\ffmpeg.exe"),
        Path(r"C:\Program Files\ffmpeg\bin\ffmpeg.exe"),
        Path("/usr/bin/ffmpeg"),
        Path("/usr/local/bin/ffmpeg"),
    ]:
        if fixed.exists():
            candidates.append(fixed)

    for ff in candidates:
        fp = ff.with_name("ffprobe.exe" if ff.suffix.lower() == ".exe" else "ffprobe")
        if ff.exists() and fp.exists():
            return str(ff), str(fp)

    raise RuntimeError(
        "FFmpeg/FFprobe binaries were not found. Install FFmpeg (e.g. winget install Gyan.FFmpeg) or set FFMPEG_PATH/FFPROBE_PATH."
    )


def has_ffmpeg_filter(ffmpeg_bin: str, filter_name: str) -> bool:
    try:
        proc = subprocess.run(
            [ffmpeg_bin, "-hide_banner", "-filters"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
        )
        return re.search(rf"\b{re.escape(filter_name)}\b", proc.stdout) is not None
    except Exception:
        return False


def probe_media(ffprobe_bin: str, file_path: Path) -> Dict[str, Any]:
    if not file_path.exists():
        raise FileNotFoundError(f"Media file not found: {file_path}")
    proc = subprocess.run(
        [
            ffprobe_bin,
            "-v",
            "error",
            "-show_format",
            "-show_streams",
            "-of",
            "json",
            str(file_path),
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"ffprobe failed for {file_path.name}: {proc.stderr.strip()}")
    data = json.loads(proc.stdout)
    fmt = data.get("format") or {}
    streams = data.get("streams") or []
    v_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    a_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)

    duration = 0.0
    for candidate in (
        fmt.get("duration"),
        v_stream.get("duration") if v_stream else None,
        a_stream.get("duration") if a_stream else None,
    ):
        if candidate is not None:
            try:
                val = float(candidate)
                if math.isfinite(val) and val > 0:
                    duration = val
                    break
            except (TypeError, ValueError):
                pass

    fps = 0.0
    if v_stream and v_stream.get("r_frame_rate"):
        raw_fps = str(v_stream["r_frame_rate"])
        if "/" in raw_fps:
            num, den = raw_fps.split("/", 1)
            try:
                if float(den) > 0:
                    fps = float(num) / float(den)
            except ValueError:
                pass

    return {
        "duration": duration,
        "width": int(v_stream.get("width", 0)) if v_stream else 0,
        "height": int(v_stream.get("height", 0)) if v_stream else 0,
        "fps": fps,
        "has_video": v_stream is not None,
        "has_audio": a_stream is not None,
        "size": int(fmt.get("size", file_path.stat().st_size)),
    }


def _hex_to_ass_color(hex_color: str, alpha_0_to_255: int = 0) -> str:
    clean = hex_color.strip().lstrip("#")
    if len(clean) != 6:
        clean = "FFFFFF"
    r, g, b = clean[0:2], clean[2:4], clean[4:6]
    aa = f"{max(0, min(255, alpha_0_to_255)):02X}"
    return f"&H{aa}{b.upper()}{g.upper()}{r.upper()}"


def _ms_to_ass_ts(ms: int) -> str:
    ms = max(0, int(ms))
    cs = int(round(ms / 10.0))
    hours = cs // 360000
    cs %= 360000
    minutes = cs // 6000
    cs %= 6000
    seconds = cs // 100
    centis = cs % 100
    return f"{hours}:{minutes:02d}:{seconds:02d}.{centis:02d}"


def _ass_alignment(position: str, h_align: str, v_align: str) -> int:
    col = 1 if h_align == "left" else (3 if h_align == "right" else 2)
    if position == "top" or v_align == "top":
        row_offset = 6
    elif position == "center" or v_align == "middle":
        row_offset = 3
    else:
        row_offset = 0
    return row_offset + col


def _measure_text_block_px(
    lines: List[str], font_family: str, font_px: int, line_spacing_px: int
) -> Tuple[int, int]:
    """Measure rendered multi-line width/height using Windows GDI when available, with safe fallback."""
    if sys.platform == "win32":
        try:
            import ctypes
            from ctypes import wintypes

            gdi32 = ctypes.windll.gdi32
            user32 = ctypes.windll.user32
            hdc = user32.GetDC(0)
            if hdc:
                try:
                    # CreateFontW height is negative for character height in pixels
                    hfont = gdi32.CreateFontW(
                        -int(font_px), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 4, 0, font_family
                    )
                    old = gdi32.SelectObject(hdc, hfont)
                    max_w = 0
                    total_h = 0
                    sz = wintypes.SIZE()
                    for idx, line in enumerate(lines):
                        clean = re.sub(r"<[^>]+>", "", line).strip() or " "
                        gdi32.GetTextExtentPoint32W(hdc, clean, len(clean), ctypes.byref(sz))
                        max_w = max(max_w, int(sz.cx))
                        total_h += max(int(sz.cy), int(font_px * 1.15))
                        if idx < len(lines) - 1:
                            total_h += max(0, int(line_spacing_px))
                    gdi32.SelectObject(hdc, old)
                    gdi32.DeleteObject(hfont)
                    if max_w > 0 and total_h > 0:
                        return max_w, total_h
                finally:
                    user32.ReleaseDC(0, hdc)
        except Exception:
            pass

    max_chars = max((len(re.sub(r"<[^>]+>", "", l)) for l in lines), default=1)
    est_w = int(round(max_chars * font_px * 0.48))
    est_h = int(round(len(lines) * (font_px * 1.18) + max(0, len(lines) - 1) * line_spacing_px))
    return max(80, est_w), max(font_px, est_h)


def _rounded_rect_ass_path(x0: int, y0: int, x1: int, y1: int, r: int) -> str:
    r = max(0, min(r, (x1 - x0) // 2, (y1 - y0) // 2))
    if r <= 1:
        return f"m {x0} {y0} l {x1} {y0} l {x1} {y1} l {x0} {y1}"
    k = int(round(r * 0.55228475))
    return (
        f"m {x0 + r} {y0} "
        f"l {x1 - r} {y0} "
        f"b {x1 - r + k} {y0} {x1} {y0 + r - k} {x1} {y0 + r} "
        f"l {x1} {y1 - r} "
        f"b {x1} {y1 - r + k} {x1 - r + k} {y1} {x1 - r} {y1} "
        f"l {x0 + r} {y1} "
        f"b {x0 + r - k} {y1} {x0} {y1 - r + k} {x0} {y1 - r} "
        f"l {x0} {y0 + r} "
        f"b {x0} {y0 + r - k} {x0 + r - k} {y0} {x0 + r} {y0}"
    )


def write_ass_from_srt(
    srt_path: Path,
    ass_path: Path,
    main_audio_duration_sec: float,
    width: int,
    height: int,
    sub_cfg: Dict[str, Any],
) -> int:
    raw_text = srt_path.read_text(encoding="utf-8-sig")
    cues: List[SrtCue] = parse_and_validate_srt(raw_text)

    max_ms = int(round(main_audio_duration_sec * 1000))
    font_family = str(sub_cfg.get("fontFamily") or "Noto Sans Telugu Condensed")
    base_size = float(sub_cfg.get("fontSize") or 58)
    zoom = max(0.25, float(sub_cfg.get("zoom", 1.4)))
    line_spacing_px = float(sub_cfg.get("lineSpacing", 3)) * (height / 1152.0)
    # Match Resolve's fontSize * zoom visually on the target frame height
    scaled_size = max(16, int(round(base_size * zoom * (height / 1152.0))))

    primary_col = _hex_to_ass_color(str(sub_cfg.get("fontColor") or "#FFFFFF"), 0)
    outline_col = _hex_to_ass_color(str(sub_cfg.get("outlineColor") or "#000000"), 0)
    outline_px = max(0, int(round(float(sub_cfg.get("outlineThickness", 0)) * (height / 1152.0))))

    bg_opacity = max(0.0, min(1.0, float(sub_cfg.get("backgroundOpacity", 0.5))))
    bg_hex = str(sub_cfg.get("backgroundColor") or "#000000")
    corner_radius_ratio = max(0.0, min(0.5, float(sub_cfg.get("cornerRadius", 0.045))))
    use_rounded_box = bg_opacity > 0.01

    alpha_255 = int(round((1.0 - bg_opacity) * 255))
    box_fill_col = _hex_to_ass_color(bg_hex, alpha_255)

    position = str(sub_cfg.get("position") or "center")
    h_align = str(sub_cfg.get("horizontalAlign") or "center")
    v_align = str(sub_cfg.get("verticalAlign") or "middle")
    v_offset_pct = float(sub_cfg.get("verticalOffsetPct", 4.8))
    alignment = _ass_alignment(position, h_align, v_align)

    scale_x = width / 2048.0
    scale_y = height / 1152.0
    margin_x = max(0, int(round(float(sub_cfg.get("safeMarginX", 96)) * scale_x)))
    base_margin_y = float(sub_cfg.get("safeMarginY", 72))
    if position == "lower-third" and v_align == "bottom":
        base_margin_y = max(base_margin_y, 88.0)
    margin_v = max(0, int(round(base_margin_y * scale_y)))

    # If centered or custom rounded box, position text accurately at anchor coordinates
    is_center_mode = (position == "center" or v_align == "middle")
    if is_center_mode:
        anchor_y = int(round((height / 2.0) + (height * v_offset_pct / 100.0)))
    elif position == "top" or v_align == "top":
        anchor_y = margin_v + int(round(scaled_size * 0.8))
    else:
        anchor_y = height - margin_v - int(round(scaled_size * 0.8))

    if h_align == "left":
        anchor_x = margin_x
    elif h_align == "right":
        anchor_x = width - margin_x
    else:
        anchor_x = width // 2

    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,{font_family},{scaled_size},{primary_col},&H000000FF,{outline_col},&H80000000,0,0,0,0,100,100,0,0,1,{outline_px},0,{alignment},{margin_x},{margin_x},{margin_v},1
Style: Box,Arial,20,{box_fill_col},&H00000000,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    lines = [header]
    written = 0
    pad_x = max(18, int(round(scaled_size * 0.44)))
    pad_y = max(10, int(round(scaled_size * 0.22)))

    for cue in cues:
        if cue.start_ms >= max_ms:
            continue
        start_ms = max(0, cue.start_ms)
        end_ms = min(max_ms, cue.end_ms)
        if end_ms <= start_ms:
            continue

        raw_lines = [ln for ln in cue.text.replace("\r\n", "\n").replace("\r", "\n").split("\n") if ln.strip()]
        if not raw_lines:
            raw_lines = [cue.text]

        escaped_text = (
            cue.text.replace("\\", r"\\")
            .replace("{", r"\{")
            .replace("}", r"\}")
            .replace("<i>", r"{\i1}")
            .replace("</i>", r"{\i0}")
            .replace("<I>", r"{\i1}")
            .replace("</I>", r"{\i0}")
            .replace("<b>", r"{\b1}")
            .replace("</b>", r"{\b0}")
            .replace("<B>", r"{\b1}")
            .replace("</B>", r"{\b0}")
            .replace("<u>", r"{\u1}")
            .replace("</u>", r"{\u0}")
            .replace("\r\n", "\n")
            .replace("\r", "\n")
            .replace("\n", r"\N")
        )
        escaped_text = re.sub(r"</?(?:font|span)[^>]*>", "", escaped_text, flags=re.IGNORECASE)

        start_ts = _ms_to_ass_ts(start_ms)
        end_ts = _ms_to_ass_ts(end_ms)

        if use_rounded_box:
            txt_w, txt_h = _measure_text_block_px(raw_lines, font_family, scaled_size, int(round(line_spacing_px)))
            box_w = min(width - 2 * margin_x, txt_w + pad_x * 2)
            box_h = min(height - 40, txt_h + pad_y * 2)

            if h_align == "left":
                bx0 = max(16, anchor_x - pad_x)
                bx1 = bx0 + box_w
                text_x = bx0 + pad_x
            elif h_align == "right":
                bx1 = min(width - 16, anchor_x + pad_x)
                bx0 = bx1 - box_w
                text_x = bx1 - pad_x
            else:
                bx0 = max(16, int(round(anchor_x - box_w / 2.0)))
                bx1 = bx0 + box_w
                text_x = anchor_x

            if position == "top" or v_align == "top":
                by0 = margin_v
                by1 = by0 + box_h
                text_y = by0 + pad_y
            elif is_center_mode:
                by0 = max(16, int(round(anchor_y - box_h / 2.0)))
                by1 = by0 + box_h
                text_y = anchor_y
            else:
                by1 = height - margin_v
                by0 = max(16, by1 - box_h)
                text_y = by1 - pad_y

            # Corner radius proportional to box dimensions (Resolve 0.045 -> ~18-24px pill corners)
            radius_px = max(6, int(round(min(box_w, box_h) * max(0.08, corner_radius_ratio * 2.8))))
            shape = _rounded_rect_ass_path(bx0, by0, bx1, by1, radius_px)
            lines.append(
                f"Dialogue: 0,{start_ts},{end_ts},Box,,0,0,0,,{{\\pos(0,0)\\p1}}{shape}{{\\p0}}\n"
            )
            lines.append(
                f"Dialogue: 1,{start_ts},{end_ts},Default,,0,0,0,,{{\\pos({text_x},{text_y})}}{escaped_text}\n"
            )
        else:
            pos_tag = f"{{\\pos({anchor_x},{anchor_y})}}" if is_center_mode else ""
            lines.append(
                f"Dialogue: 1,{start_ts},{end_ts},Default,,0,0,0,,{pos_tag}{escaped_text}\n"
            )
        written += 1

    ass_path.write_text("".join(lines), encoding="utf-8")
    return written


def _escape_filter_path(path: Path) -> str:
    # FFmpeg filtergraph escaping for Windows paths: forward slashes and escaped colon
    s = str(path.resolve()).replace("\\", "/")
    s = s.replace(":", r"\:")
    s = s.replace("'", r"\'")
    return s


def _atempo_chain(tempo: float) -> str:
    # Fallback pitch-preserving atempo chain (each stage supports 0.5 .. 100.0)
    factors: List[float] = []
    remaining = max(0.05, min(100.0, tempo))
    while remaining < 0.5:
        factors.append(0.5)
        remaining /= 0.5
    while remaining > 2.0:
        factors.append(2.0)
        remaining /= 2.0
    factors.append(remaining)
    return ",".join(f"atempo={f:.6f}" for f in factors)


def _image_filter(
    width: int,
    height: int,
    fps: float,
    duration_sec: float,
    scaling_mode: str,
    positioning: str,
) -> str:
    crop_y = "0" if positioning == "top" else ("ih-oh" if positioning == "bottom" else "(ih-oh)/2")
    pad_y = "0" if positioning == "top" else ("oh-ih" if positioning == "bottom" else "(oh-ih)/2")

    if positioning == "ken-burns-subtle":
        total_frames = max(2, int(round(duration_sec * fps)))
        return (
            f"scale={width * 2}:{height * 2}:force_original_aspect_ratio=increase,"
            f"crop={width * 2}:{height * 2},"
            f"zoompan=z='min(1.06,1+0.06*on/{total_frames})':"
            f"x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':"
            f"d={total_frames}:s={width}x{height}:fps={fps},"
            f"setsar=1,trim=duration={duration_sec:.6f},setpts=PTS-STARTPTS,settb=AVTB,format=yuv420p"
        )

    if scaling_mode == "fill":
        base = f"scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height}:(iw-ow)/2:{crop_y}"
    elif scaling_mode == "crop":
        base = (
            f"crop='min(iw,{width})':'min(ih,{height})':'max(0,(iw-{width})/2)':"
            f"'max(0,{crop_y if crop_y != '(ih-oh)/2' else '(ih-oh)/2'})',"
            f"pad={width}:{height}:(ow-iw)/2:{pad_y}:black"
        )
    elif scaling_mode == "stretch":
        base = f"scale={width}:{height}"
    else:  # fit
        base = (
            f"scale={width}:{height}:force_original_aspect_ratio=decrease,"
            f"pad={width}:{height}:(ow-iw)/2:{pad_y}:black"
        )

    return f"{base},fps={fps},setsar=1,trim=duration={duration_sec:.6f},setpts=PTS-STARTPTS,settb=AVTB,format=yuv420p"


def _layer_overlay_coords(preset: str, offset_x: int, offset_y: int) -> Tuple[str, str]:
    if preset == "top-left":
        return str(offset_x), str(offset_y)
    if preset == "top-right":
        return f"W-w+{offset_x}", str(offset_y)
    if preset == "bottom-left":
        return str(offset_x), f"H-h+{offset_y}"
    if preset == "bottom-right":
        return f"W-w+{offset_x}", f"H-h+{offset_y}"
    if preset == "custom":
        return str(offset_x), str(offset_y)
    return f"(W-w)/2+{offset_x}", f"(H-h)/2+{offset_y}"


def render_project_video(
    spec: Dict[str, Any],
    progress_cb: Optional[Callable[[int, str, str], None]] = None,
) -> Dict[str, Any]:
    def emit(pct: int, stage: str, msg: str):
        if progress_cb:
            progress_cb(pct, stage, msg)

    ffmpeg_bin, ffprobe_bin = find_ffmpeg_binaries()

    intro_path = Path(spec["introVideoPath"])
    outro_path = Path(spec["outroVideoPath"])
    image_path = Path(spec["imagePath"])
    main_audio_path = Path(spec["mainAudioPath"])
    srt_path = Path(spec["srtPath"])
    output_mp4_path = Path(spec["outputMp4Path"])
    output_mp4_path.parent.mkdir(parents=True, exist_ok=True)

    layer_audio_raw = spec.get("layerAudioPath")
    layer_video_raw = spec.get("layerVideoPath")
    layer_audio_path = Path(layer_audio_raw) if layer_audio_raw else None
    layer_video_path = Path(layer_video_raw) if layer_video_raw else None

    gen_cfg = spec.get("generalSettings") or {}
    sub_cfg = spec.get("subtitleSettings") or {}
    layer_cfg = spec.get("layerSettings") or {}
    layer_audio_cfg = layer_cfg.get("audio") or {}
    layer_video_cfg = layer_cfg.get("video") or {}

    res_str = str(gen_cfg.get("videoResolution") or "2048x1152")
    width, height = map(int, res_str.lower().split("x"))
    fps = float(gen_cfg.get("frameRate") or 24)
    sample_rate = int(gen_cfg.get("audioSampleRate") or 48000)
    audio_bitrate = int(gen_cfg.get("audioBitrateKbps") or 320)
    render_quality = str(gen_cfg.get("renderQuality") or "high")
    crf = 16 if render_quality == "master" else (23 if render_quality == "medium" else 18)
    preset = "slow" if render_quality == "master" else "medium"
    scaling_mode = str(gen_cfg.get("imageScalingMode") or "fit")
    positioning = str(gen_cfg.get("imagePositioning") or "center")
    intro_audio_enabled = bool(gen_cfg.get("introAudioEnabled", False))
    transition_type = str(gen_cfg.get("transitionType") or "none")
    transition_dur = float(gen_cfg.get("transitionDurationSec") or 0.5)

    emit(18, "Validating inputs", "Probing media durations with ffprobe.")
    intro_info = probe_media(ffprobe_bin, intro_path)
    outro_info = probe_media(ffprobe_bin, outro_path)
    main_audio_info = probe_media(ffprobe_bin, main_audio_path)

    d_intro = intro_info["duration"]
    d_outro = outro_info["duration"]
    d_main_audio = main_audio_info["duration"]
    if d_intro <= 0 or d_outro <= 0:
        raise RuntimeError("Intro and outro videos must have valid positive durations.")

    plan = compute_timeline_plan(d_intro, d_main_audio, d_outro)
    d_image = plan.middle_image_duration_sec
    d_total = plan.final_video_duration_sec

    use_layer_audio = bool(layer_audio_cfg.get("enabled", True)) and layer_audio_path is not None and layer_audio_path.exists()
    use_layer_video = bool(layer_video_cfg.get("enabled", True)) and layer_video_path is not None and layer_video_path.exists()

    layer_audio_info = probe_media(ffprobe_bin, layer_audio_path) if use_layer_audio else None
    if use_layer_audio and (not layer_audio_info or layer_audio_info["duration"] <= 0):
        raise RuntimeError("LAYER audio file is empty or unreadable.")

    emit(28, "Importing subtitles", "Validating SRT and building ASS subtitle track.")
    ass_path = output_mp4_path.with_suffix(".ass")
    cue_count = write_ass_from_srt(srt_path, ass_path, d_main_audio, width, height, sub_cfg)

    emit(38, "Adjusting timeline", "Constructing FFmpeg timeline, layers, and audio mix.")
    cmd: List[str] = [ffmpeg_bin, "-y"]
    # Input 0: intro video
    cmd += ["-i", str(intro_path)]
    # Input 1: main image looped for exact main image duration
    cmd += ["-loop", "1", "-framerate", str(fps), "-t", f"{d_image:.6f}", "-i", str(image_path)]
    # Input 2: outro video
    cmd += ["-i", str(outro_path)]
    # Input 3: main audio
    cmd += ["-i", str(main_audio_path)]

    next_idx = 4
    layer_video_idx: Optional[int] = None
    layer_audio_idx: Optional[int] = None

    if use_layer_video and layer_video_path is not None:
        cmd += ["-stream_loop", "-1", "-i", str(layer_video_path)]
        layer_video_idx = next_idx
        next_idx += 1

    if use_layer_audio and layer_audio_path is not None:
        cmd += ["-i", str(layer_audio_path)]
        layer_audio_idx = next_idx
        next_idx += 1

    filters: List[str] = []

    # 1. Intro video normalized
    filters.append(
        f"[0:v]scale={width}:{height}:force_original_aspect_ratio=decrease,"
        f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:black,"
        f"fps={fps},setsar=1,trim=duration={d_intro:.6f},setpts=PTS-STARTPTS,settb=AVTB,format=yuv420p[v_intro]"
    )

    # 2. Main image normalized
    filters.append(f"[1:v]{_image_filter(width, height, fps, d_image, scaling_mode, positioning)}[v_img]")

    # 3. Layer video overlaid ONLY on main image section
    if layer_video_idx is not None:
        opacity = max(0.0, min(1.0, float(layer_video_cfg.get("opacity", 0.35))))
        lv_scale_mode = str(layer_video_cfg.get("scaleMode") or "fill")
        lv_scale_pct = max(10.0, min(200.0, float(layer_video_cfg.get("scalePct", 100))))
        lv_preset = str(layer_video_cfg.get("positionPreset") or "center")
        lv_ox = int(layer_video_cfg.get("offsetX", 0))
        lv_oy = int(layer_video_cfg.get("offsetY", 0))
        lv_blend = str(layer_video_cfg.get("blendMode") or "normal")

        ow = max(2, int(round(width * lv_scale_pct / 100.0)) // 2 * 2)
        oh = max(2, int(round(height * lv_scale_pct / 100.0)) // 2 * 2)
        if lv_scale_mode == "fill":
            lv_scale = f"scale={ow}:{oh}:force_original_aspect_ratio=increase,crop={ow}:{oh}"
        elif lv_scale_mode == "fit":
            lv_scale = f"scale={ow}:{oh}:force_original_aspect_ratio=decrease"
        else:
            lv_scale = f"scale={ow}:{oh}"

        ox_expr, oy_expr = _layer_overlay_coords(lv_preset, lv_ox, lv_oy)
        filters.append(
            f"[{layer_video_idx}:v]trim=duration={d_image:.6f},setpts=PTS-STARTPTS,fps={fps},"
            f"{lv_scale},setsar=1,settb=AVTB[v_layer_raw]"
        )

        if lv_blend in ("screen", "add") and ow == width and oh == height and lv_ox == 0 and lv_oy == 0:
            ff_blend = "addition" if lv_blend == "add" else "screen"
            filters.append(f"[v_layer_raw]format=yuv420p[v_layer_blend]")
            filters.append(
                f"[v_img][v_layer_blend]blend=all_mode={ff_blend}:all_opacity={opacity:.3f},format=yuv420p[v_main]"
            )
        else:
            filters.append(f"[v_layer_raw]format=yuva420p,colorchannelmixer=aa={opacity:.3f}[v_layer_alpha]")
            filters.append(
                f"[v_img][v_layer_alpha]overlay=x='{ox_expr}':y='{oy_expr}':shortest=1:format=auto,format=yuv420p[v_main]"
            )
    else:
        filters.append("[v_img]copy[v_main]")

    # 4. Outro video normalized (silent)
    filters.append(
        f"[2:v]scale={width}:{height}:force_original_aspect_ratio=decrease,"
        f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:black,"
        f"fps={fps},setsar=1,trim=duration={d_outro:.6f},setpts=PTS-STARTPTS,settb=AVTB,format=yuv420p[v_outro]"
    )

    # 5. Concatenate intro -> main -> outro (optional fade transitions)
    if transition_type == "fade" and 0.1 <= transition_dur < min(d_intro, d_image, d_outro) / 2:
        t1 = max(0.0, d_intro - transition_dur)
        t2 = max(0.0, d_intro + d_image - 2 * transition_dur)
        filters.append(
            f"[v_intro][v_main]xfade=transition=fade:duration={transition_dur:.3f}:offset={t1:.3f}[v_im]"
        )
        filters.append(
            f"[v_im][v_outro]xfade=transition=fade:duration={transition_dur:.3f}:offset={t2:.3f}[v_cat]"
        )
        d_total = max(d_main_audio, d_total - 2 * transition_dur)
    else:
        filters.append("[v_intro][v_main][v_outro]concat=n=3:v=1:a=0[v_cat]")

    # 6. Burn subtitles (00:00 to D_main_audio; ASS cues already clamped)
    ass_escaped = _escape_filter_path(ass_path)
    font_dirs: List[str] = []
    local_app = os.environ.get("LOCALAPPDATA", "")
    if local_app:
        user_fonts = Path(local_app) / "Microsoft" / "Windows" / "Fonts"
        if user_fonts.exists():
            font_dirs.append(_escape_filter_path(user_fonts))
    if font_dirs:
        filters.append(f"[v_cat]ass='{ass_escaped}':fontsdir='{font_dirs[0]}'[v_out]")
    else:
        filters.append(f"[v_cat]ass='{ass_escaped}'[v_out]")

    # 7. Audio graph: main audio starts at 00:00 -> ends at D_main_audio; outro is silent
    filters.append(
        f"[3:a]aformat=sample_fmts=fltp:sample_rates={sample_rate}:channel_layouts=stereo,"
        f"atrim=duration={d_main_audio:.6f},asetpts=PTS-STARTPTS,apad=whole_dur={d_total:.6f}[a_main]"
    )

    audio_mix_inputs = ["[a_main]"]

    if intro_audio_enabled and intro_info["has_audio"]:
        filters.append(
            f"[0:a]aformat=sample_fmts=fltp:sample_rates={sample_rate}:channel_layouts=stereo,"
            f"atrim=duration={d_intro:.6f},asetpts=PTS-STARTPTS,apad=whole_dur={d_total:.6f}[a_intro]"
        )
        audio_mix_inputs.append("[a_intro]")

    if layer_audio_idx is not None and layer_audio_info is not None:
        d_layer_src = layer_audio_info["duration"]
        tempo = d_layer_src / d_image
        preserve_pitch = bool(layer_audio_cfg.get("preservePitch", True))
        use_rubberband = preserve_pitch and has_ffmpeg_filter(ffmpeg_bin, "rubberband")

        if use_rubberband:
            stretch_filter = f"rubberband=tempo={tempo:.6f}:pitchq=quality"
        elif preserve_pitch:
            stretch_filter = _atempo_chain(tempo)
        else:
            stretch_filter = f"asetrate={int(round(sample_rate * tempo))},aresample={sample_rate}"

        la_vol = max(0.0, min(3.0, float(layer_audio_cfg.get("volume", 0.25))))
        fade_in = max(0.0, min(d_image / 2.0, float(layer_audio_cfg.get("fadeInSec", 1.5))))
        fade_out = max(0.0, min(d_image / 2.0, float(layer_audio_cfg.get("fadeOutSec", 2.0))))
        delay_ms = int(round(d_intro * 1000))

        la_chain = [
            f"[{layer_audio_idx}:a]aformat=sample_fmts=fltp:sample_rates={sample_rate}:channel_layouts=stereo",
            stretch_filter,
            f"atrim=duration={d_image:.6f}",
            "asetpts=PTS-STARTPTS",
            f"volume={la_vol:.4f}",
        ]
        if fade_in > 0.01:
            la_chain.append(f"afade=t=in:st=0:d={fade_in:.3f}")
        if fade_out > 0.01:
            fade_out_st = max(0.0, d_image - fade_out)
            la_chain.append(f"afade=t=out:st={fade_out_st:.3f}:d={fade_out:.3f}")
        if delay_ms > 0:
            la_chain.append(f"adelay={delay_ms}|{delay_ms}")
        la_chain.append(f"apad=whole_dur={d_total:.6f}[a_layer]")
        filters.append(",".join(la_chain))
        audio_mix_inputs.append("[a_layer]")

    if len(audio_mix_inputs) == 1:
        filters.append(f"{audio_mix_inputs[0]}atrim=duration={d_total:.6f}[a_out]")
    else:
        filters.append(
            f"{''.join(audio_mix_inputs)}amix=inputs={len(audio_mix_inputs)}:duration=longest:normalize=0,"
            f"atrim=duration={d_total:.6f}[a_out]"
        )

    filter_graph = ";\n".join(filters)
    filter_script_path = output_mp4_path.with_suffix(".filtergraph.txt")
    filter_script_path.write_text(filter_graph, encoding="utf-8")

    tmp_mp4 = output_mp4_path.with_suffix(".tmp.mp4")
    if tmp_mp4.exists():
        tmp_mp4.unlink()

    cmd += [
        "-filter_complex",
        filter_graph,
        "-map",
        "[v_out]",
        "-map",
        "[a_out]",
        "-c:v",
        "libx264",
        "-preset",
        preset,
        "-crf",
        str(crf),
        "-pix_fmt",
        "yuv420p",
        "-r",
        str(fps),
        "-c:a",
        "aac",
        "-ar",
        str(sample_rate),
        "-b:a",
        f"{audio_bitrate}k",
        "-t",
        f"{d_total:.6f}",
        "-movflags",
        "+faststart",
        "-progress",
        "pipe:1",
        "-nostats",
        str(tmp_mp4),
    ]

    emit(45, "Rendering video", f"Rendering {output_mp4_path.name} locally with FFmpeg ({width}x{height} @ {fps}fps).")
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
    )

    last_pct = 45
    tail_lines: List[str] = []
    assert proc.stdout is not None
    for line in proc.stdout:
        clean = line.strip()
        if not clean:
            continue
        if clean.startswith("out_time_us="):
            try:
                out_us = int(clean.split("=", 1)[1])
                ratio = max(0.0, min(1.0, out_us / max(1.0, d_total * 1_000_000.0)))
                pct = 45 + int(round(ratio * 43))  # 45% -> 88%
                if pct >= last_pct + 4:
                    last_pct = pct
                    emit(pct, "Rendering video", f"FFmpeg encoding progress: {int(round(ratio * 100))}%")
            except ValueError:
                pass
        elif not clean.startswith(("frame=", "fps=", "stream_", "bitrate=", "total_size=", "out_time=", "dup_frames=", "drop_frames=", "speed=", "progress=")):
            tail_lines.append(clean)
            if len(tail_lines) > 25:
                tail_lines.pop(0)

    ret = proc.wait()
    if ret != 0 or not tmp_mp4.exists() or tmp_mp4.stat().st_size <= 0:
        err_tail = "\n".join(tail_lines[-10:])
        raise RuntimeError(f"FFmpeg exited with code {ret}:\n{err_tail}")

    out_info = probe_media(ffprobe_bin, tmp_mp4)
    if not out_info["has_video"] or out_info["duration"] <= 0:
        raise RuntimeError("FFmpeg output verification failed: rendered MP4 has invalid streams or 0 duration.")

    tmp_mp4.replace(output_mp4_path)
    return {
        "outputMp4Path": str(output_mp4_path),
        "mp4SizeBytes": output_mp4_path.stat().st_size,
        "cueCount": cue_count,
        "timeline": {
            "introDurationSec": round(d_intro, 3),
            "middleImageStartSec": round(d_intro, 3),
            "middleImageDurationSec": round(d_image, 3),
            "conclusionStartSec": round(d_main_audio, 3),
            "conclusionDurationSec": round(d_outro, 3),
            "mainAudioDurationSec": round(d_main_audio, 3),
            "finalVideoDurationSec": round(d_total, 3),
        },
    }


def main():
    parser = argparse.ArgumentParser(description="Ramayana FFmpeg Video Renderer")
    parser.add_argument("--spec", help="Path to JSON render spec file")
    parser.add_argument("--check", action="store_true", help="Check FFmpeg & FFprobe availability and exit")
    args = parser.parse_args()

    if args.check:
        ff, fp = find_ffmpeg_binaries()
        proc = subprocess.run([ff, "-version"], capture_output=True, text=True, timeout=10)
        first_line = proc.stdout.splitlines()[0] if proc.stdout else "ffmpeg"
        print(json.dumps({
            "ok": True,
            "ffmpeg": ff,
            "ffprobe": fp,
            "version": first_line,
            "rubberband": has_ffmpeg_filter(ff, "rubberband"),
            "ass": has_ffmpeg_filter(ff, "ass"),
        }), flush=True)
        return

    if not args.spec:
        raise SystemExit("--spec <path> is required unless --check is passed.")

    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))

    def on_progress(pct: int, stage: str, msg: str):
        print(json.dumps({"event": "progress", "progress": pct, "stage": stage, "message": msg}), flush=True)

    result = render_project_video(spec, progress_cb=on_progress)
    print(json.dumps({"event": "complete", "result": result}), flush=True)


if __name__ == "__main__":
    main()
