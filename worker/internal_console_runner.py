"""
Ramayana Video Automation Studio — Internal DaVinci Resolve Py3 Console Runner

Supports both:
  1. New folder layout (STATIC/intro, STATIC/outro, LAYER, INCOMING/projectXXX, COMPLETED)
     — builds a Resolve timeline from scratch (no per-project .drp template required)
     or runs the local FFmpeg renderer when executionMode == 'ffmpeg'.
  2. Legacy master .drp template clone-and-replace mode when driveFolders.templateFile is set.
"""

import builtins
import inspect
import json
import os
import platform
import shutil
import socket
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Dict, Optional

SCRIPT_DIR = Path(__file__).resolve().parent if "__file__" in globals() else Path.cwd()
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from ffmpeg_renderer import find_ffmpeg_binaries, probe_media, render_project_video  # noqa: E402
from srt_utils import parse_and_validate_srt  # noqa: E402
from timeline_math import compute_timeline_plan, seconds_to_frames  # noqa: E402


def _resolve_handle(explicit_resolve=None):
    if explicit_resolve is not None:
        return explicit_resolve

    namespaces = [globals()]
    main_mod = sys.modules.get("__main__")
    if main_mod is not None:
        namespaces.append(vars(main_mod))
    namespaces.append(vars(builtins))

    frame = inspect.currentframe()
    try:
        while frame is not None:
            namespaces.append(frame.f_locals)
            namespaces.append(frame.f_globals)
            frame = frame.f_back
    finally:
        del frame

    for ns in namespaces:
        if ns.get("resolve") is not None:
            return ns["resolve"]
        if ns.get("app") is not None and hasattr(ns["app"], "GetResolve"):
            r = ns["app"].GetResolve()
            if r is not None:
                return r
        if ns.get("fu") is not None and hasattr(ns["fu"], "GetApp"):
            r = ns["fu"].GetApp().GetResolve()
            if r is not None:
                return r
    return None


def _http_json(url: str, key: str, method: str = "GET", payload=None, timeout: int = 30):
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={
            "X-Worker-Key": key,
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            try:
                return json.loads(raw)
            except json.JSONDecodeError as exc:
                raise RuntimeError(
                    f"Studio server at {url} returned non-JSON response (status {resp.status})."
                ) from exc
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")[:250]
        raise RuntimeError(f"Studio API HTTP {exc.code} at {url}: {body}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Cannot reach Studio API at {url}: {exc.reason}") from exc


def _report_progress(studio_url: str, key: str, job_id: str, status: str, progress: int, stage: str, message: str):
    _http_json(
        f"{studio_url}/api/worker/jobs/{job_id}/progress",
        key,
        method="POST",
        payload={
            "status": status,
            "progress": progress,
            "currentStage": stage,
            "message": message,
        },
        timeout=15,
    )


def _download_relay(studio_url: str, key: str, file_id: str, dest: Path):
    dest.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(
        f"{studio_url}/api/worker/drive/download/{file_id}",
        headers={"X-Worker-Key": key},
    )
    with urllib.request.urlopen(req, timeout=180) as resp:
        dest.write_bytes(resp.read())
    if not dest.exists() or dest.stat().st_size <= 0:
        raise RuntimeError(f"Downloaded file {dest.name} is empty or missing.")


def _upload_relay(studio_url: str, key: str, folder_id: str, file_path: Path, mime_type: str):
    if not file_path.exists() or file_path.stat().st_size <= 0:
        raise RuntimeError(f"Refusing to upload missing or empty output: {file_path}")
    req = urllib.request.Request(
        f"{studio_url}/api/worker/drive/upload",
        data=file_path.read_bytes(),
        method="POST",
        headers={
            "X-Worker-Key": key,
            "X-Folder-Id": folder_id,
            "X-File-Name": file_path.name,
            "X-Mime-Type": mime_type,
        },
    )
    with urllib.request.urlopen(req, timeout=600) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _safe_work_path(work_dir: Path, job_id: str, filename: str) -> Path:
    safe_job = "".join(c for c in job_id if c.isalnum() or c in ("_", "-"))
    safe_name = Path(filename).name
    target = (work_dir / safe_job / safe_name).resolve()
    if os.path.commonpath([str(work_dir), str(target)]) != str(work_dir):
        raise ValueError(f"Unsafe path traversal detected for {filename}")
    target.parent.mkdir(parents=True, exist_ok=True)
    return target


def _find_clip_by_name(timeline, track_type: str, track_index: int, target_name: str):
    items = timeline.GetItemListInTrack(track_type, track_index) or []
    for item in items:
        if item.GetName() == target_name:
            return item
    return None


def _ensure_static_assets(studio_url: str, key: str, work_dir: Path) -> Dict[str, Optional[Path]]:
    assets_meta = _http_json(f"{studio_url}/api/worker/drive/assets", key, method="GET", timeout=30)
    cache_dir = work_dir / "_static_cache"
    cache_dir.mkdir(parents=True, exist_ok=True)

    result: Dict[str, Optional[Path]] = {
        "intro": None,
        "outro": None,
        "layerAudio": None,
        "layerVideo": None,
    }
    for slot in ("intro", "outro", "layerAudio", "layerVideo"):
        ref = assets_meta.get(slot)
        if not ref:
            continue
        local_file = cache_dir / f"{slot}_{Path(ref['name']).name}"
        meta_file = cache_dir / f"{slot}_{Path(ref['name']).name}.meta.json"
        need_dl = True
        if local_file.exists() and meta_file.exists() and local_file.stat().st_size > 0:
            try:
                prev = json.loads(meta_file.read_text(encoding="utf-8"))
                if prev.get("id") == ref.get("id") and prev.get("modifiedTime") == ref.get("modifiedTime"):
                    need_dl = False
            except Exception:
                need_dl = True
        if need_dl:
            _download_relay(studio_url, key, ref["id"], local_file)
            meta_file.write_text(json.dumps(ref), encoding="utf-8")
        result[slot] = local_file

    if not result["intro"] or not result["outro"]:
        raise RuntimeError("STATIC/intro and STATIC/outro videos are required on Google Drive.")
    return result


def _process_dynamic_resolve_timeline(
    resolve,
    studio_url: str,
    key: str,
    work_dir: Path,
    job: dict,
    config: dict,
    assets: Dict[str, Optional[Path]],
    image_path: Path,
    audio_path: Path,
    srt_path: Path,
):
    job_id = job["id"]
    base_name = job["baseName"]
    folders = config["driveFolders"]
    gen = config["generalSettings"]
    layer_cfg = config.get("layerSettings") or {}
    layer_vid_cfg = layer_cfg.get("video") or {}
    fps = float(gen.get("frameRate") or 24)
    width, height = map(int, str(gen.get("videoResolution") or "1920x1080").split("x"))

    _, ffprobe_bin = find_ffmpeg_binaries()
    d_intro = probe_media(ffprobe_bin, assets["intro"])["duration"]
    d_outro = probe_media(ffprobe_bin, assets["outro"])["duration"]
    d_main_audio = probe_media(ffprobe_bin, audio_path)["duration"]
    plan = compute_timeline_plan(d_intro, d_main_audio, d_outro)

    _report_progress(studio_url, key, job_id, "Opening Resolve", 32, "Creating timeline in DaVinci Resolve", f"Building timeline for {base_name}.")
    pm = resolve.GetProjectManager()
    project_name = f"{base_name}_{uuid.uuid4().hex[:6]}"
    project = pm.CreateProject(project_name) or pm.LoadProject(project_name)
    if project is None:
        raise RuntimeError(f"Resolve could not create project {project_name}.")

    project.SetSetting("timelineResolutionWidth", str(width))
    project.SetSetting("timelineResolutionHeight", str(height))
    project.SetSetting("timelineFrameRate", str(int(fps)))

    media_pool = project.GetMediaPool()
    media_storage = resolve.GetMediaStorage()
    timeline = media_pool.CreateEmptyTimeline(f"{base_name}_Timeline")
    if timeline is None:
        raise RuntimeError("Resolve failed to create empty timeline.")
    project.SetCurrentTimeline(timeline)
    timeline.AddTrack("video")
    timeline.AddTrack("audio")

    start_tc = timeline.GetStartFrame()
    intro_frames = seconds_to_frames(d_intro, fps)
    img_start_frame = start_tc + intro_frames
    img_dur_frames = seconds_to_frames(plan.middle_image_duration_sec, fps)
    outro_start_frame = start_tc + seconds_to_frames(plan.conclusion_start_sec, fps)
    outro_frames = seconds_to_frames(d_outro, fps)
    audio_frames = seconds_to_frames(plan.main_audio_duration_sec, fps)

    _report_progress(studio_url, key, job_id, "Adjusting timeline", 55, "Assembling intro, image, outro, and layer clips", "Appending clips to Resolve timeline.")
    mp_intro = media_storage.AddItemListToMediaPool([str(assets["intro"])])[0]
    mp_img = media_storage.AddItemListToMediaPool([str(image_path)])[0]
    mp_outro = media_storage.AddItemListToMediaPool([str(assets["outro"])])[0]
    mp_main_aud = media_storage.AddItemListToMediaPool([str(audio_path)])[0]

    # V1: Intro (video-only), Main Image, Outro (video-only, silent)
    media_pool.AppendToTimeline([
        {"mediaPoolItem": mp_intro, "mediaType": 1, "trackIndex": 1, "recordFrame": start_tc, "startFrame": 0, "endFrame": intro_frames},
        {"mediaPoolItem": mp_img, "mediaType": 1, "trackIndex": 1, "recordFrame": img_start_frame, "startFrame": 0, "endFrame": img_dur_frames},
        {"mediaPoolItem": mp_outro, "mediaType": 1, "trackIndex": 1, "recordFrame": outro_start_frame, "startFrame": 0, "endFrame": outro_frames},
        {"mediaPoolItem": mp_main_aud, "mediaType": 2, "trackIndex": 1, "recordFrame": start_tc, "startFrame": 0, "endFrame": audio_frames},
    ])

    # V2: Loop layer_video across [img_start_frame, outro_start_frame)
    if assets.get("layerVideo") and layer_vid_cfg.get("enabled", True):
        lv_dur = probe_media(ffprobe_bin, assets["layerVideo"])["duration"]
        lv_frames = max(1, seconds_to_frames(lv_dur, fps))
        mp_lv = media_storage.AddItemListToMediaPool([str(assets["layerVideo"])])[0]
        cursor = 0
        opacity_pct = float(layer_vid_cfg.get("opacity", 0.35)) * 100.0
        while cursor < img_dur_frames:
            chunk = min(lv_frames, img_dur_frames - cursor)
            appended = media_pool.AppendToTimeline([{
                "mediaPoolItem": mp_lv,
                "mediaType": 1,
                "trackIndex": 2,
                "recordFrame": img_start_frame + cursor,
                "startFrame": 0,
                "endFrame": chunk,
            }])
            if appended:
                for item in appended:
                    item.SetProperty("Opacity", opacity_pct)
            cursor += chunk

    # A2: Layer audio during main image section
    if assets.get("layerAudio") and (layer_cfg.get("audio") or {}).get("enabled", True):
        mp_la = media_storage.AddItemListToMediaPool([str(assets["layerAudio"])])[0]
        media_pool.AppendToTimeline([{
            "mediaPoolItem": mp_la,
            "mediaType": 2,
            "trackIndex": 2,
            "recordFrame": img_start_frame,
            "startFrame": 0,
            "endFrame": img_dur_frames,
        }])

    _report_progress(studio_url, key, job_id, "Importing subtitles", 72, "Importing supplied SRT subtitle file", f"Importing {srt_path.name}.")
    media_storage.AddItemListToMediaPool([str(srt_path)])

    out_mp4 = _safe_work_path(work_dir, job_id, job["outputMp4Name"])
    _report_progress(studio_url, key, job_id, "Rendering video", 82, "Rendering final MP4 in DaVinci Resolve", f"Rendering {out_mp4.name}.")
    project.SetRenderSettings({
        "TargetDir": str(out_mp4.parent),
        "CustomName": out_mp4.stem,
        "FormatWidth": width,
        "FormatHeight": height,
        "FrameRate": fps,
        "ExportVideo": True,
        "ExportAudio": True,
    })
    project.SetCurrentRenderFormatAndCodec("mp4", "H264")
    render_id = project.AddRenderJob()
    project.StartRendering(render_id)
    while project.IsRenderingInProgress():
        time.sleep(2)
    render_status = project.GetRenderJobStatus(render_id)
    if not isinstance(render_status, dict) or render_status.get("JobStatus") != "Complete":
        raise RuntimeError(f"DaVinci Resolve render failed: {render_status}")

    _report_progress(studio_url, key, job_id, "Uploading outputs", 94, "Uploading MP4 to Google Drive COMPLETED/", f"Uploading {out_mp4.name}.")
    mp4_up = _upload_relay(studio_url, key, folders["completedFolder"]["id"], out_mp4, "video/mp4")
    _http_json(
        f"{studio_url}/api/worker/jobs/{job_id}/complete",
        key,
        method="POST",
        payload={
            "outputMp4DriveId": mp4_up["id"],
            "outputMp4Url": mp4_up["webViewLink"],
            "mp4SizeBytes": out_mp4.stat().st_size,
        },
        timeout=20,
    )
    print(f"Completed job {base_name} via Resolve dynamic timeline!")


def _process_job(resolve, studio_url: str, key: str, work_dir: Path, job: dict, config: dict):
    job_id = job["id"]
    base_name = job["baseName"]
    folders = config["driveFolders"]
    tpl = config["templateMapping"]
    gen = config["generalSettings"]

    if not folders.get("completedFolder"):
        raise RuntimeError("Drive COMPLETED folder must be configured.")

    _report_progress(studio_url, key, job_id, "Downloading files", 20, "Downloading project inputs from Drive", f"Downloading 3-file set for {base_name}.")
    image_path = _safe_work_path(work_dir, job_id, job["imageFile"]["name"])
    audio_path = _safe_work_path(work_dir, job_id, job["audioFile"]["name"])
    srt_path = _safe_work_path(work_dir, job_id, job["srtFile"]["name"])

    _download_relay(studio_url, key, job["imageFile"]["id"], image_path)
    _download_relay(studio_url, key, job["audioFile"]["id"], audio_path)
    _download_relay(studio_url, key, job["srtFile"]["id"], srt_path)
    parse_and_validate_srt(srt_path.read_text(encoding="utf-8-sig"))

    # Mode 1: FFmpeg local render (default & recommended)
    if gen.get("executionMode", "ffmpeg") == "ffmpeg":
        assets = _ensure_static_assets(studio_url, key, work_dir)
        out_mp4 = _safe_work_path(work_dir, job_id, job["outputMp4Name"])
        spec = {
            "introVideoPath": str(assets["intro"]),
            "outroVideoPath": str(assets["outro"]),
            "layerAudioPath": str(assets["layerAudio"]) if assets.get("layerAudio") else None,
            "layerVideoPath": str(assets["layerVideo"]) if assets.get("layerVideo") else None,
            "imagePath": str(image_path),
            "mainAudioPath": str(audio_path),
            "srtPath": str(srt_path),
            "outputMp4Path": str(out_mp4),
            "generalSettings": gen,
            "subtitleSettings": config.get("subtitleSettings") or {},
            "layerSettings": config.get("layerSettings") or {},
        }
        render_res = render_project_video(
            spec,
            progress_cb=lambda pct, st, msg: _report_progress(studio_url, key, job_id, st, pct, msg, msg),
        )
        _report_progress(studio_url, key, job_id, "Uploading outputs", 94, "Uploading MP4 to Google Drive COMPLETED/", f"Uploading {out_mp4.name}.")
        mp4_up = _upload_relay(studio_url, key, folders["completedFolder"]["id"], out_mp4, "video/mp4")
        _http_json(
            f"{studio_url}/api/worker/jobs/{job_id}/complete",
            key,
            method="POST",
            payload={
                "outputMp4DriveId": mp4_up["id"],
                "outputMp4Url": mp4_up["webViewLink"],
                "mp4SizeBytes": render_res["mp4SizeBytes"],
            },
            timeout=20,
        )
        print(f"Completed job {base_name} with FFmpeg and uploaded {out_mp4.name}!")
        return

    # Mode 2: Resolve dynamic timeline without requiring per-project .drp
    if resolve is None:
        raise RuntimeError("DaVinci Resolve 'resolve' object is unavailable in this console.")

    if not folders.get("templateFile"):
        assets = _ensure_static_assets(studio_url, key, work_dir)
        _process_dynamic_resolve_timeline(
            resolve, studio_url, key, work_dir, job, config, assets, image_path, audio_path, srt_path
        )
        return

    # Mode 3: Legacy master .drp template mode
    template_path = _safe_work_path(work_dir, job_id, folders["templateFile"]["name"])
    working_copy = _safe_work_path(work_dir, job_id, f"{base_name}_WorkingCopy.drp")
    _download_relay(studio_url, key, folders["templateFile"]["id"], template_path)
    shutil.copy2(template_path, working_copy)

    plan = compute_timeline_plan(
        float(tpl["introDurationSec"]),
        float(job["mainAudioDurationSec"]),
        float(tpl["conclusionDurationSec"]),
    )

    _report_progress(studio_url, key, job_id, "Opening Resolve", 32, "Importing working copy into DaVinci Resolve", f"Opening working project copy {working_copy.name}.")
    pm = resolve.GetProjectManager()
    working_name = f"{base_name}_{uuid.uuid4().hex[:6]}"
    if not pm.ImportProject(str(working_copy), working_name):
        raise RuntimeError("Resolve failed to import working project copy.")
    project = pm.LoadProject(working_name)
    if project is None:
        raise RuntimeError(f"Unable to load imported Resolve project {working_name}.")

    timeline = None
    for idx in range(1, project.GetTimelineCount() + 1):
        candidate = project.GetTimelineByIndex(idx)
        if candidate and candidate.GetName() == tpl["timelineName"]:
            timeline = candidate
            break
    if timeline is None:
        timeline = project.GetCurrentTimeline()
    if timeline is None:
        raise RuntimeError(f"Configured timeline '{tpl['timelineName']}' not found in template.")
    project.SetCurrentTimeline(timeline)

    fps = float(tpl.get("fps") or gen.get("frameRate") or 24)
    media_pool = project.GetMediaPool()
    media_storage = resolve.GetMediaStorage()

    _report_progress(studio_url, key, job_id, "Replacing image", 46, "Replacing middle image clip", f"Importing {image_path.name} into Media Pool.")
    imported_img = media_storage.AddItemListToMediaPool([str(image_path)])
    if not imported_img:
        raise RuntimeError("Resolve MediaPool failed to import replacement image.")

    _report_progress(studio_url, key, job_id, "Replacing audio", 56, "Replacing main audio clip", f"Importing {audio_path.name} into Media Pool.")
    imported_aud = media_storage.AddItemListToMediaPool([str(audio_path)])
    if not imported_aud:
        raise RuntimeError("Resolve MediaPool failed to import replacement main audio.")

    _report_progress(
        studio_url,
        key,
        job_id,
        "Adjusting timeline",
        65,
        "Calculating exact frame offsets (Middle Image = Main Audio - Intro)",
        f"Image duration: {plan.middle_image_duration_sec}s; Conclusion at {plan.conclusion_start_sec}s.",
    )
    start_tc = timeline.GetStartFrame()
    img_start_frame = start_tc + seconds_to_frames(plan.middle_image_start_sec, fps)
    img_dur_frames = seconds_to_frames(plan.middle_image_duration_sec, fps)
    concl_start_frame = start_tc + seconds_to_frames(plan.conclusion_start_sec, fps)
    audio_dur_frames = seconds_to_frames(plan.main_audio_duration_sec, fps)

    old_image_item = _find_clip_by_name(timeline, "video", int(tpl["imageTrackIndex"]), tpl["imageClipName"])
    old_audio_item = _find_clip_by_name(timeline, "audio", int(tpl["mainAudioTrackIndex"]), tpl["mainAudioClipName"])
    concl_item = _find_clip_by_name(timeline, "video", int(tpl["conclusionTrackIndex"]), tpl["conclusionClipName"])

    if old_image_item:
        timeline.DeleteClips([old_image_item], False)
    if old_audio_item:
        timeline.DeleteClips([old_audio_item], False)

    media_pool.AppendToTimeline([{
        "mediaPoolItem": imported_img[0],
        "mediaType": 1,
        "trackIndex": int(tpl["imageTrackIndex"]),
        "recordFrame": img_start_frame,
        "startFrame": 0,
        "endFrame": img_dur_frames,
    }])
    media_pool.AppendToTimeline([{
        "mediaPoolItem": imported_aud[0],
        "mediaType": 2,
        "trackIndex": int(tpl["mainAudioTrackIndex"]),
        "recordFrame": start_tc,
        "startFrame": 0,
        "endFrame": audio_dur_frames,
    }])
    if concl_item:
        concl_mp_item = concl_item.GetMediaPoolItem()
        if concl_mp_item is not None:
            concl_in = int(concl_item.GetLeftOffset() or 0)
            concl_dur = int(concl_item.GetDuration() or seconds_to_frames(float(tpl["conclusionDurationSec"]), fps))
            timeline.DeleteClips([concl_item], False)
            media_pool.AppendToTimeline([{
                "mediaPoolItem": concl_mp_item,
                "trackIndex": int(tpl["conclusionTrackIndex"]),
                "recordFrame": concl_start_frame,
                "startFrame": concl_in,
                "endFrame": concl_in + concl_dur,
            }])

    _report_progress(studio_url, key, job_id, "Importing subtitles", 72, "Importing supplied SRT subtitle file", f"Importing {srt_path.name}.")
    media_storage.AddItemListToMediaPool([str(srt_path)])

    out_drp = _safe_work_path(work_dir, job_id, job["outputDrpName"] or f"{base_name}_Project.drp")
    out_mp4 = _safe_work_path(work_dir, job_id, job["outputMp4Name"])

    _report_progress(studio_url, key, job_id, "Saving project", 80, "Exporting new .drp project", f"Saving {out_drp.name}.")
    if not pm.ExportProject(working_name, str(out_drp)):
        raise RuntimeError("Failed to export finished .drp project from Resolve.")

    _report_progress(studio_url, key, job_id, "Rendering video", 86, "Rendering final MP4 in DaVinci Resolve", f"Rendering {out_mp4.name}.")
    width, height = map(int, gen["videoResolution"].split("x"))
    project.SetRenderSettings({
        "TargetDir": str(out_mp4.parent),
        "CustomName": out_mp4.stem,
        "FormatWidth": width,
        "FormatHeight": height,
        "FrameRate": float(gen["frameRate"]),
        "ExportVideo": True,
        "ExportAudio": True,
    })
    project.SetCurrentRenderFormatAndCodec("mp4", "H264")
    render_id = project.AddRenderJob()
    project.StartRendering(render_id)
    while project.IsRenderingInProgress():
        time.sleep(2)

    render_status = project.GetRenderJobStatus(render_id)
    if not isinstance(render_status, dict) or render_status.get("JobStatus") != "Complete":
        raise RuntimeError(f"DaVinci Resolve render failed: {render_status}")

    _report_progress(studio_url, key, job_id, "Uploading outputs", 94, "Uploading .drp and .mp4 to Google Drive", "Verifying rendered file sizes before upload.")
    drp_up = _upload_relay(studio_url, key, folders["completedFolder"]["id"], out_drp, "application/octet-stream")
    mp4_up = _upload_relay(studio_url, key, folders["completedFolder"]["id"], out_mp4, "video/mp4")

    _http_json(
        f"{studio_url}/api/worker/jobs/{job_id}/complete",
        key,
        method="POST",
        payload={
            "outputDrpDriveId": drp_up["id"],
            "outputDrpUrl": drp_up["webViewLink"],
            "drpSizeBytes": out_drp.stat().st_size,
            "outputMp4DriveId": mp4_up["id"],
            "outputMp4Url": mp4_up["webViewLink"],
            "mp4SizeBytes": out_mp4.stat().st_size,
        },
        timeout=20,
    )
    print(f"Completed job {base_name} and uploaded to Google Drive!")


def run_once(config_path: str = "", resolve_obj=None):
    resolve = _resolve_handle(resolve_obj)

    cfg_file = Path(config_path) if config_path else (SCRIPT_DIR / "worker_config.json")
    if not cfg_file.exists():
        raise RuntimeError(f"Could not find worker_config.json at {cfg_file}")

    cfg = json.loads(cfg_file.read_text(encoding="utf-8"))
    studio_url = str(cfg["studio_api_url"]).rstrip("/")
    key = str(cfg["worker_api_key"]).strip()
    work_dir = (cfg_file.parent / str(cfg.get("work_dir", "./resolve_workdir"))).resolve()
    work_dir.mkdir(parents=True, exist_ok=True)

    _http_json(
        f"{studio_url}/api/worker/heartbeat",
        key,
        method="POST",
        payload={
            "workerId": f"resolve-console-{socket.gethostname()}",
            "hostname": socket.gethostname(),
            "resolveVersion": str(resolve.GetVersionString()) if resolve is not None else "FFmpeg Local Runner",
            "resolveConnected": resolve is not None,
            "osPlatform": f"{platform.system()} {platform.release()}",
            "pythonVersion": platform.python_version(),
            "workDir": str(work_dir),
        },
    )

    poll = _http_json(f"{studio_url}/api/worker/poll", key, method="POST")
    job = poll.get("job")
    if not job:
        print("Connected to Ramayana Studio! Queue is currently empty.")
        return

    try:
        _process_job(resolve, studio_url, key, work_dir, job, poll["config"])
    except Exception as job_err:
        try:
            _http_json(
                f"{studio_url}/api/worker/jobs/{job['id']}/fail",
                key,
                method="POST",
                payload={"errorDetails": str(job_err), "stage": "Rendering video"},
                timeout=15,
            )
        finally:
            raise
