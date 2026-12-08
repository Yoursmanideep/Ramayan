# DaVinci Resolve Rendering Worker Setup

This worker runs on the workstation where **DaVinci Resolve Studio** is installed. Web browsers and cloud containers cannot execute DaVinci Resolve directly; this worker bridges the Studio queue and your local Resolve instance.

## 1. Enable External Scripting in DaVinci Resolve
1. Open DaVinci Resolve Studio.
2. Go to **Preferences → System → General**.
3. Set **External scripting using** to **Local**.
4. Restart DaVinci Resolve and leave it running before starting the worker.

## 2. Configure Environment Variables
```bash
# macOS example
export RESOLVE_SCRIPT_API="/Library/Application Support/Blackmagic Design/DaVinci Resolve/Developer/Scripting/Modules"
export STUDIO_API_URL="https://your-studio-app-url"
export WORKER_API_KEY="rvas_wk_..."
export GOOGLE_APPLICATION_CREDENTIALS="/path/to/drive-service-account.json"
```

## 3. Install Dependencies & Run
```bash
cd worker
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python test_worker_logic.py
python resolve_worker.py
```
