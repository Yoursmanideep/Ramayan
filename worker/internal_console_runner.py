"""
Ramayana Video Automation Studio — Internal DaVinci Resolve Py3 Console Runner

Designed to run INSIDE DaVinci Resolve's built-in Console (Workspace -> Console -> Py3)
using the pre-injected `resolve` / `fu.GetApp().GetResolve()` object so it does not require
Preferences -> External scripting using: Local.

Note: On DaVinci Resolve Free 21.1+, Blackmagic Design may restrict Python scripting APIs
to DaVinci Resolve Studio. Test in Py3 Console first with: print(resolve)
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

SCRIPT_DIR = Path(__file__).resolve().parent if "__file__" in globals() else Path.cwd()
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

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
                    f"Studio server at {url} returned non-JSON response (status {resp.status}). "
                    f"If using a private dev preview URL, open the published/shared Studio URL and download a fresh worker_config.json."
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
    req = urllib.request.Request(
        f"{studio_url}/api/worker/drive/download/{file_id}",
        headers={"X-Worker-Key": key},
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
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


def _process_job(resolve, studio_url: str, key: str, work_dir: Path, job: dict, config: dict):
    job_id = job["id"]
    base_name = job["baseName"]
    folders = config["driveFolders"]
    tpl = config["templateMapping"]
    gen = config["generalSettings"]

    if not folders.get("templateFile") or not folders.get("completedFolder"):
        raise RuntimeError("Drive template .drp and Completed folder must be configured.")

    _report_progress(studio_url, key, job_id, "Downloading files", 20, "Downloading inputs & template .drp", "Downloading validated 3-file set from Drive.")
    template_path = _safe_work_path(work_dir, job_id, folders["templateFile"]["name"])
    working_copy = _safe_work_path(work_dir, job_id, f"{base_name}_WorkingCopy.drp")
    image_path = _safe_work_path(work_dir, job_id, job["imageFile"]["name"])
    audio_path = _safe_work_path(work_dir, job_id, job["audioFile"]["name"])
    srt_path = _safe_work_path(work_dir, job_id, job["srtFile"]["name"])

    _download_relay(studio_url, key, folders["templateFile"]["id"], template_path)
    shutil.copy2(template_path, working_copy)
    _download_relay(studio_url, key, job["imageFile"]["id"], image_path)
    _download_relay(studio_url, key, job["audioFile"]["id"], audio_path)
    _download_relay(studio_url, key, job["srtFile"]["id"], srt_path)

    parse_and_validate_srt(srt_path.read_text(encoding="utf-8-sig"))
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

    fps = float(tpl.get("fps") or gen.get("frameRate") or 30)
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

    out_drp = _safe_work_path(work_dir, job_id, job["outputDrpName"])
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
    if resolve is None:
        raise RuntimeError(
            "DaVinci Resolve 'resolve' object is unavailable in this console (Blackmagic restricts scripting on some Free builds to DaVinci Resolve Studio)."
        )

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
            "resolveVersion": str(resolve.GetVersionString()),
            "resolveConnected": True,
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
