$ErrorActionPreference = "SilentlyContinue"
$projDir = "C:\Users\Yours Manideep\Downloads\ramayana-video-automation-studio (1)"
$scriptsDir = Join-Path $projDir "scripts"

# 1. Ensure server is running and responsive
& (Join-Path $scriptsDir "ensure_studio_running.ps1")

# 2. Ensure System Tray watchdog is running (single instance via mutex inside studio_tray.ps1)
Start-Process -FilePath "powershell.exe" `
    -ArgumentList "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$scriptsDir\studio_tray.ps1`"" `
    -WorkingDirectory $projDir `
    -WindowStyle Hidden

# 3. Open in standalone Windows App mode (Edge or Chrome --app=http://localhost:3000)
$browserExe = $null
foreach ($candidate in @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
)) {
    if (Test-Path $candidate) {
        $browserExe = $candidate
        break
    }
}

if ($browserExe) {
    Start-Process -FilePath $browserExe -ArgumentList "--app=http://localhost:3000 --window-size=1400,900"
} else {
    Start-Process "http://localhost:3000"
}
