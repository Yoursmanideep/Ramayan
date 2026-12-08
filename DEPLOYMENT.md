# Ramayana Video Automation Studio — Architecture & Deployment Guide

## 1. System Architecture
- **Frontend**: React 19 + TypeScript + Tailwind CSS v4 (`src/`). Authenticates Google Drive via Firebase Auth OAuth 2.0 (`https://www.googleapis.com/auth/drive`, token kept strictly in memory).
- **Backend Orchestration Server**: Express + TypeScript (`server.ts`) backed by persistent SQLite (`data/studio.db` via `node:sqlite`) on port `3000`. Provides Google Drive proxy routes, strict 3-file input validation, duplicate fingerprint detection, timeline calculation, SRT validation, and authenticated worker endpoints (`X-Worker-Key`).
- **DaVinci Resolve Rendering Worker**: Standalone Python worker (`worker/resolve_worker.py`) executing on a local workstation with DaVinci Resolve Studio installed.

## 2. Database Schema (`server/db.ts`)
- `studio_config(id, config_json, updated_at)`: Persistent Drive folder mappings, `.drp` template track/clip mappings, subtitle styling, and general render settings.
- `jobs(id, base_name, input_fingerprint, status, progress, current_stage, started_at, completed_at, created_at, error_details, image_file_json, audio_file_json, srt_file_json, main_audio_duration_sec, timeline_summary_json, output_drp_name, output_drp_drive_id, output_drp_url, output_mp4_name, output_mp4_drive_id, output_mp4_url, logs_json, allow_rerun)`: Full job queue, preserved inputs, and timestamped execution logs.
- `worker_state(worker_id, payload_json, last_heartbeat_at)`: Live workstation heartbeat and Resolve API health.
- `worker_auth(id, salt, key_hash, created_at)`: Scrypt-hashed worker credential when `WORKER_API_KEY` env var is not set.

## 3. Local Development & Build
```bash
npm install
npm run lint
npm run build
npm run start
```

## 4. Environment Variables
See `.env.example`:
- `WORKER_API_KEY`: Optional server-side shared secret for `/api/worker/*`. If omitted, generate one from the **System / Worker Status** page.
- `DATABASE_PATH`: Optional SQLite file path (defaults to `./data/studio.db`).
