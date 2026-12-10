param(
    [switch]$OpenBrowser
)

$ErrorActionPreference = "SilentlyContinue"
$projDir = "C:\Users\Yours Manideep\Downloads\ramayana-video-automation-studio (1)"
$dataDir = Join-Path $projDir "data"
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null

function Test-StudioReady {
    try {
        $resp = Invoke-WebRequest -Uri "http://localhost:3000/api/health" -UseBasicParsing -TimeoutSec 2
        return ($resp.StatusCode -eq 200)
    } catch {
        return $false
    }
}

if (-not (Test-StudioReady)) {
    $tsxCmd = Join-Path $projDir "node_modules\.bin\tsx.cmd"
    $distIndex = Join-Path $projDir "dist\index.html"
    $outLog = Join-Path $dataDir "studio_server.log"
    $errLog = Join-Path $dataDir "studio_server_err.log"

    if (Test-Path $distIndex) {
        $env:NODE_ENV = "production"
    }

    if (Test-Path $tsxCmd) {
        Start-Process -FilePath "cmd.exe" `
            -ArgumentList "/c `"`"$tsxCmd`" server.ts`"" `
            -WorkingDirectory $projDir `
            -WindowStyle Hidden `
            -RedirectStandardOutput $outLog `
            -RedirectStandardError $errLog
    } else {
        Start-Process -FilePath "npm.cmd" `
            -ArgumentList "run", "dev" `
            -WorkingDirectory $projDir `
            -WindowStyle Hidden `
            -RedirectStandardOutput $outLog `
            -RedirectStandardError $errLog
    }

    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Milliseconds 500
        if (Test-StudioReady) { break }
    }
}

if ($OpenBrowser) {
    Start-Process "http://localhost:3000"
}
