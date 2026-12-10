"""
Ramayana Video Automation Studio — Standalone Local Worker (FFmpeg + Optional DaVinci Resolve)

Polls the Studio backend via X-Worker-Key when running in external worker mode,
supports the VIDEO_AUTOMATION/ (STATIC/intro, STATIC/outro, LAYER, INCOMING, COMPLETED)
folder structure, renders MP4 locally with FFmpeg (default) or DaVinci Resolve,
and uploads completed MP4 outputs back to Google Drive COMPLETED/.
"""

import json
import os
import platform
import shutil
import socket
import sys
import time
import uuid
from pathlib import Path
from typing import Any, Dict, Optional

import requests
from google.oauth2 import service_account
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload, MediaIoBaseDownload

from ffmpeg_renderer import find_ffmpeg_binaries, probe_media, render_project_video
from srt_utils import parse_and_validate_srt
from timeline_math import compute_timeline_plan, seconds_to_frames


SCRIPT_DIR = Path(__file__).resolve().parent
CONFIG_FILE = SCRIPT_DIR / "worker_config.json"
_file_cfg: Dict[str, Any] = {}
if CONFIG_FILE.exists():
    try:
        _file_cfg = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
    except Exception:
        _file_cfg = {}

STUDIO_API_URL = (
    os.environ.get("STUDIO_API_URL") or str(_file_cfg.get("studio_api_url") or "http://localhost:3000")
).rstrip("/")
WORKER_API_KEY = (
    os.environ.get("WORKER_API_KEY") or str(_file_cfg.get("worker_api_key") or "")
).strip()
WORK_DIR = Path(
    os.environ.get("RESOLVE_WORK_DIR") or str(_file_cfg.get("work_dir") or "./resolve_workdir")
).resolve()
GOOGLE_SA_JSON = (
    os.environ.get("GOOGLE_APPLICATION_CREDENTIALS")
    or str(_file_cfg.get("google_service_account_json") or "")
).strip()
POLL_INTERVAL_SEC = int(os.environ.get("WORKER_POLL_INTERVAL_SEC", "10"))
WORKER_ID = os.environ.get("WORKER_ID", f"studio-worker-{socket.gethostname()}")


def safe_work_path(job_id: str, filename: str) -> Path:
    safe_job = "".join(c for c in job_id if c.isalnum() or c in ("_", "-"))
    safe_name = Path(filename).name
    target = (WORK_DIR / safe_job / safe_name).resolve()
    if os.path.commonpath([str(WORK_DIR), str(target)]) != str(WORK_DIR):
        raise ValueError(f"Unsafe path traversal detected for {filename}")
    target.parent.mkdir(parents=True, exist_ok=True)
    return target


def connect_resolve() -> Optional[Any]:
    candidate_dirs = [
        os.environ.get("RESOLVE_SCRIPT_API"),
        r"C:\ProgramData\Blackmagic Design\DaVinci Resolve\Support\Developer\Scripting\Modules",
        "/Library/Application Support/Blackmagic Design/DaVinci Resolve/Developer/Scripting/Modules",
        "/opt/resolve/Developer/Scripting/Modules",
    ]
    for path_str in candidate_dirs:
        if path_str and Path(path_str).exists() and path_str not in sys.path:
            sys.path.append(path_str)
    try:
        import DaVinciResolveScript as bmd  # type: ignore

        return bmd.scriptapp("Resolve")
    except Exception:
        return None


def build_drive_service():
    sa_path = Path(GOOGLE_SA_JSON) if GOOGLE_SA_JSON else (SCRIPT_DIR / "service-account.json")
    if sa_path.exists():
        creds = service_account.Credentials.from_service_account_file(
            str(sa_path),
            scopes=["https://www.googleapis.com/auth/drive"],
        )
        return build("drive", "v3", credentials=creds)
    return None


def download_drive_file(drive, file_id: str, dest_path: Path) -> Path:
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    if drive is None:
        resp = requests.get(
            f"{STUDIO_API_URL}/api/worker/drive/download/{file_id}",
            headers={"X-Worker-Key": WORKER_API_KEY},
            timeout=180,
        )
        resp.raise_for_status()
        dest_path.write_bytes(resp.content)
    else:
        request = drive.files().get_media(fileId=file_id, supportsAllDrives=True)
        with open(dest_path, "wb") as fh:
            downloader = MediaIoBaseDownload(fh, request)
            done = False
            while not done:
                _, done = downloader.next_chunk()
    if not dest_path.exists() or dest_path.stat().st_size <= 0:
        raise RuntimeError(f"Downloaded file {dest_path.name} is empty or missing.")
    return dest_path


def upload_drive_file(drive, folder_id: str, file_path: Path, mime_type: str) -> Dict[str, Any]:
    if not file_path.exists() or file_path.stat().st_size <= 0:
        raise RuntimeError(f"Refusing to upload missing or empty output: {file_path}")
    if drive is None:
        with open(file_path, "rb") as fh:
            resp = requests.post(
                f"{STUDIO_API_URL}/api/worker/drive/upload",
                headers={
                    "X-Worker-Key": WORKER_API_KEY,
                    "X-Folder-Id": folder_id,
                    "X-File-Name": file_path.name,
                    "X-Mime-Type": mime_type,
                },
                data=fh,
                timeout=600,
            )
        resp.raise_for_status()
        return resp.json()

    metadata = {"name": file_path.name, "parents": [folder_id]}
    media = MediaFileUpload(str(file_path), mimetype=mime_type, resumable=True)
    return (
        drive.files()
        .create(
            body=metadata,
            media_body=media,
            fields="id,name,size,webViewLink",
            supportsAllDrives=True,
        )
        .execute()
    )


def api_headers() -> Dict[str, str]:
    return {"X-Worker-Key": WORKER_API_KEY, "Content-Type": "application/json"}


def report_progress(job_id: str, status: str, progress: int, stage: str, message: str):
    requests.post(
        f"{STUDIO_API_URL}/api/worker/jobs/{job_id}/progress",
        headers=api_headers(),
        json={
            "status": status,
            "progress": progress,
            "currentStage": stage,
            "message": message,
        },
        timeout=15,
    ).raise_for_status()


def send_heartbeat(resolve: Optional[Any], active_job_id: Optional[str] = None):
    resolve_version = "FFmpeg Local Worker"
    resolve_connected = False
    if resolve is not None:
        try:
            resolve_version = str(resolve.GetVersionString())
            resolve_connected = True
        except Exception:
            resolve_connected = False

    requests.post(
        f"{STUDIO_API_URL}/api/worker/heartbeat",
        headers=api_headers(),
        json={
            "workerId": WORKER_ID,
            "hostname": socket.gethostname(),
            "resolveVersion": resolve_version,
            "resolveConnected": resolve_connected,
            "activeJobId": active_job_id,
            "osPlatform": f"{platform.system()} {platform.release()}",
            "pythonVersion": platform.python_version(),
            "workDir": str(WORK_DIR),
        },
        timeout=10,
    ).raise_for_status()


def ensure_static_assets(drive) -> Dict[str, Optional[Path]]:
    resp = requests.get(
        f"{STUDIO_API_URL}/api/worker/drive/assets",
        headers=api_headers(),
        timeout=30,
    )
    resp.raise_for_status()
    assets_meta = resp.json()

    cache_dir = WORK_DIR / "_static_cache"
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
            download_drive_file(drive, ref["id"], local_file)
            meta_file.write_text(json.dumps(ref), encoding="utf-8")
        result[slot] = local_file

    if not result["intro"] or not result["outro"]:
        raise RuntimeError("STATIC/intro and STATIC/outro videos are required on Google Drive.")
    return result


def find_clip_by_name(timeline, track_type: str, track_index: int, target_name: str):
    items = timeline.GetItemListInTrack(track_type, track_index) or []
    for item in items:
        if item.GetName() == target_name:
            return item
    return None


def process_job(resolve, drive, job: Dict[str, Any], config: Dict[str, Any]):
    job_id = job["id"]
    base_name = job["baseName"]
    folders = config["driveFolders"]
    tpl = config["templateMapping"]
    gen = config["generalSettings"]

    if not folders.get("completedFolder"):
        raise RuntimeError("Drive COMPLETED folder must be configured.")

    report_progress(job_id, "Downloading files", 20, "Downloading inputs from Drive", f"Downloading 3-file set for {base_name}.")
    image_path = safe_work_path(job_id, job["imageFile"]["name"])
    audio_path = safe_work_path(job_id, job["audioFile"]["name"])
    srt_path = safe_work_path(job_id, job["srtFile"]["name"])

    download_drive_file(drive, job["imageFile"]["id"], image_path)
    download_drive_file(drive, job["audioFile"]["id"], audio_path)
    download_drive_file(drive, job["srtFile"]["id"], srt_path)
    parse_and_validate_srt(srt_path.read_text(encoding="utf-8-sig"))

    # Default FFmpeg local pipeline
    if gen.get("executionMode", "ffmpeg") == "ffmpeg":
        assets = ensure_static_assets(drive)
        output_mp4_path = safe_work_path(job_id, job["outputMp4Name"])
        spec = {
            "introVideoPath": str(assets["intro"]),
            "outroVideoPath": str(assets["outro"]),
            "layerAudioPath": str(assets["layerAudio"]) if assets.get("layerAudio") else None,
            "layerVideoPath": str(assets["layerVideo"]) if assets.get("layerVideo") else None,
            "imagePath": str(image_path),
            "mainAudioPath": str(audio_path),
            "srtPath": str(srt_path),
            "outputMp4Path": str(output_mp4_path),
            "generalSettings": gen,
            "subtitleSettings": config.get("subtitleSettings") or {},
            "layerSettings": config.get("layerSettings") or {},
        }
        render_res = render_project_video(
            spec,
            progress_cb=lambda pct, st, msg: report_progress(job_id, st, pct, msg, msg),
        )
        report_progress(job_id, "Uploading outputs", 94, "Uploading MP4 to COMPLETED/", f"Uploading {output_mp4_path.name}.")
        mp4_uploaded = upload_drive_file(drive, folders["completedFolder"]["id"], output_mp4_path, "video/mp4")
        requests.post(
            f"{STUDIO_API_URL}/api/worker/jobs/{job_id}/complete",
            headers=api_headers(),
            json={
                "outputMp4DriveId": mp4_uploaded["id"],
                "outputMp4Url": mp4_uploaded["webViewLink"],
                "mp4SizeBytes": render_res["mp4SizeBytes"],
            },
            timeout=20,
        ).raise_for_status()
        return

    # Optional Resolve mode
    if resolve is None:
        raise RuntimeError("DaVinci Resolve Scripting API is not connected.")

    if not folders.get("templateFile"):
        assets = ensure_static_assets(drive)
        from internal_console_runner import _process_dynamic_resolve_timeline

        _process_dynamic_resolve_timeline(
            resolve, STUDIO_API_URL, WORKER_API_KEY, WORK_DIR, job, config, assets, image_path, audio_path, srt_path
        )
        return

    # Legacy .drp template mode
    template_path = safe_work_path(job_id, folders["templateFile"]["name"])
    working_template_copy = safe_work_path(job_id, f"{base_name}_WorkingCopy.drp")
    download_drive_file(drive, folders["templateFile"]["id"], template_path)
    shutil.copy2(template_path, working_template_copy)

    plan = compute_timeline_plan(
        intro_duration_sec=float(tpl["introDurationSec"]),
        main_audio_duration_sec=float(job["mainAudioDurationSec"]),
        conclusion_duration_sec=float(tpl["conclusionDurationSec"]),
    )

    report_progress(job_id, "Opening Resolve", 32, "Importing working copy into DaVinci Resolve", f"Opening working project copy {working_template_copy.name}.")
    pm = resolve.GetProjectManager()
    working_project_name = f"{base_name}_{uuid.uuid4().hex[:6]}"
    if not pm.ImportProject(str(working_template_copy), working_project_name):
        raise RuntimeError(f"DaVinci Resolve failed to import project copy {working_template_copy}.")
    project = pm.LoadProject(working_project_name)
    if project is None:
        raise RuntimeError(f"Unable to load imported Resolve project {working_project_name}.")

    media_pool = project.GetMediaPool()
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
    media_storage = resolve.GetMediaStorage()

    report_progress(job_id, "Replacing image", 46, "Replacing middle image clip", f"Importing {image_path.name} into Media Pool.")
    imported_img = media_storage.AddItemListToMediaPool([str(image_path)])
    if not imported_img:
        raise RuntimeError("Resolve MediaPool failed to import replacement image.")

    report_progress(job_id, "Replacing audio", 56, "Replacing main audio clip", f"Importing {audio_path.name} into Media Pool.")
    imported_aud = media_storage.AddItemListToMediaPool([str(audio_path)])
    if not imported_aud:
        raise RuntimeError("Resolve MediaPool failed to import replacement main audio.")

    report_progress(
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

    old_image_item = find_clip_by_name(timeline, "video", int(tpl["imageTrackIndex"]), tpl["imageClipName"])
    old_audio_item = find_clip_by_name(timeline, "audio", int(tpl["mainAudioTrackIndex"]), tpl["mainAudioClipName"])
    concl_item = find_clip_by_name(timeline, "video", int(tpl["conclusionTrackIndex"]), tpl["conclusionClipName"])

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

    report_progress(job_id, "Importing subtitles", 72, "Importing supplied SRT subtitle file", f"Importing {srt_path.name}.")
    media_storage.AddItemListToMediaPool([str(srt_path)])

    output_drp_path = safe_work_path(job_id, job["outputDrpName"] or f"{base_name}_Project.drp")
    output_mp4_path = safe_work_path(job_id, job["outputMp4Name"])
    report_progress(job_id, "Saving project", 80, "Exporting new .drp project", f"Saving {output_drp_path.name}.")
    if not pm.ExportProject(working_project_name, str(output_drp_path)):
        raise RuntimeError("Failed to export finished .drp project from Resolve.")

    report_progress(job_id, "Rendering video", 86, "Rendering final MP4 in DaVinci Resolve", f"Rendering {output_mp4_path.name}.")
    width, height = map(int, gen["videoResolution"].split("x"))
    project.SetRenderSettings({
        "TargetDir": str(output_mp4_path.parent),
        "CustomName": output_mp4_path.stem,
        "FormatWidth": width,
        "FormatHeight": height,
        "FrameRate": float(gen["frameRate"]),
        "ExportVideo": True,
        "ExportAudio": True,
    })
    project.SetCurrentRenderFormatAndCodec("mp4", "H264")
    render_job_id = project.AddRenderJob()
    project.StartRendering(render_job_id)

    while project.IsRenderingInProgress():
        send_heartbeat(resolve, job_id)
        time.sleep(3)

    render_status = project.GetRenderJobStatus(render_job_id)
    if render_status.get("JobStatus") != "Complete":
        raise RuntimeError(f"DaVinci Resolve render failed: {render_status}")

    report_progress(job_id, "Uploading outputs", 94, "Uploading .drp and .mp4 to Google Drive", "Verifying rendered file sizes before upload.")
    drp_uploaded = upload_drive_file(drive, folders["completedFolder"]["id"], output_drp_path, "application/octet-stream")
    mp4_uploaded = upload_drive_file(drive, folders["completedFolder"]["id"], output_mp4_path, "video/mp4")

    requests.post(
        f"{STUDIO_API_URL}/api/worker/jobs/{job_id}/complete",
        headers=api_headers(),
        json={
            "outputDrpDriveId": drp_uploaded["id"],
            "outputDrpUrl": drp_uploaded["webViewLink"],
            "drpSizeBytes": output_drp_path.stat().st_size,
            "outputMp4DriveId": mp4_uploaded["id"],
            "outputMp4Url": mp4_uploaded["webViewLink"],
            "mp4SizeBytes": output_mp4_path.stat().st_size,
        },
        timeout=20,
    ).raise_for_status()


def main():
    if not WORKER_API_KEY:
        raise SystemExit("WORKER_API_KEY is required. Generate one on System / Worker Status.")
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    drive = build_drive_service()

    while True:
        resolve = connect_resolve()
        try:
            send_heartbeat(resolve)
            poll_res = requests.post(
                f"{STUDIO_API_URL}/api/worker/poll",
                headers=api_headers(),
                timeout=15,
            )
            poll_res.raise_for_status()
            payload = poll_res.json()
            job = payload.get("job")
            if job:
                try:
                    process_job(resolve, drive, job, payload["config"])
                except Exception as job_err:
                    requests.post(
                        f"{STUDIO_API_URL}/api/worker/jobs/{job['id']}/fail",
                        headers=api_headers(),
                        json={"errorDetails": str(job_err), "stage": "Rendering video"},
                        timeout=15,
                    )
        except Exception as loop_err:
            print(f"[worker-loop] {loop_err}", file=sys.stderr)
        time.sleep(POLL_INTERVAL_SEC)


if __name__ == "__main__":
    main()
