Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Prevent duplicate tray instances
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, "Global\RamayanaStudioTrayMutex", [ref]$createdNew)
if (-not $createdNew) {
    exit 0
}

$projDir = "C:\Users\Yours Manideep\Downloads\ramayana-video-automation-studio (1)"
$scriptsDir = Join-Path $projDir "scripts"
$ensureScript = Join-Path $scriptsDir "ensure_studio_running.ps1"
$launchScript = Join-Path $scriptsDir "launch_app.ps1"
$logFile = Join-Path $projDir "data\studio_server.log"

function Test-ServerHealth {
    try {
        $r = Invoke-WebRequest -Uri "http://localhost:3000/api/health" -UseBasicParsing -TimeoutSec 2
        return ($r.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Start-ServerIfNeeded {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File $ensureScript | Out-Null
}

function Restart-StudioServer {
    Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
        Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 600
    Start-ServerIfNeeded
}

$notify = New-Object System.Windows.Forms.NotifyIcon
$notify.Icon = [System.Drawing.SystemIcons]::Application
$notify.Text = "Ramayana Video Studio (Starting...)"
$notify.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip

$openAppItem = $menu.Items.Add("Open Ramayana Studio App")
$openAppItem.Add_Click({
    Start-Process -FilePath "powershell.exe" -ArgumentList "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$launchScript`"" -WindowStyle Hidden
})

$openBrowserItem = $menu.Items.Add("Open in Web Browser")
$openBrowserItem.Add_Click({
    Start-ServerIfNeeded
    Start-Process "http://localhost:3000"
})

$scanItem = $menu.Items.Add("Scan INCOMING Folder Now")
$scanItem.Add_Click({
    try {
        Invoke-WebRequest -Uri "http://localhost:3000/api/monitor/scan" -Method Post -UseBasicParsing -TimeoutSec 10 | Out-Null
        $notify.ShowBalloonTip(2500, "Ramayana Studio", "Triggered INCOMING folder scan.", [System.Windows.Forms.ToolTipIcon]::Info)
    } catch {
        $notify.ShowBalloonTip(3000, "Ramayana Studio", "Server not responding yet; restarting...", [System.Windows.Forms.ToolTipIcon]::Warning)
        Start-ServerIfNeeded
    }
})

$menu.Items.Add("-") | Out-Null

$restartItem = $menu.Items.Add("Restart Local Server")
$restartItem.Add_Click({
    $notify.Text = "Ramayana Video Studio (Restarting...)"
    Restart-StudioServer
    if (Test-ServerHealth) {
        $notify.ShowBalloonTip(2500, "Ramayana Studio", "Server restarted cleanly on localhost:3000.", [System.Windows.Forms.ToolTipIcon]::Info)
    }
})

$logsItem = $menu.Items.Add("View Server Log")
$logsItem.Add_Click({
    if (Test-Path $logFile) { Start-Process notepad.exe $logFile }
})

$menu.Items.Add("-") | Out-Null

$exitItem = $menu.Items.Add("Exit Tray Watchdog")
$exitItem.Add_Click({
    $notify.Visible = $false
    $notify.Dispose()
    [System.Windows.Forms.Application]::Exit()
})

$notify.ContextMenuStrip = $menu
$notify.Add_DoubleClick({
    Start-Process -FilePath "powershell.exe" -ArgumentList "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$launchScript`"" -WindowStyle Hidden
})

# Initial check & watchdog timer every 12 seconds
Start-ServerIfNeeded
if (Test-ServerHealth) {
    $notify.Text = "Ramayana Studio: Running (localhost:3000)"
} else {
    $notify.Text = "Ramayana Studio: Starting server..."
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 12000
$timer.Add_Tick({
    if (Test-ServerHealth) {
        $notify.Text = "Ramayana Studio: Running (localhost:3000)"
    } else {
        $notify.Text = "Ramayana Studio: Recovering server..."
        Start-ServerIfNeeded
        if (Test-ServerHealth) {
            $notify.Text = "Ramayana Studio: Running (localhost:3000)"
        }
    }
})
$timer.Start()

[System.Windows.Forms.Application]::Run()
$mutex.ReleaseMutex() | Out-Null
