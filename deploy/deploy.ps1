param(
    [string]$User = "root",
    [string]$HostIp = "174.138.19.95",
    [string]$KeyPath = "$env:USERPROFILE\.ssh\sarrinkxyz"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$FrontendDir = Join-Path $RepoRoot "frontend"
$StageDir = Join-Path $env:TEMP "sheetshelf-deploy"
$ArchivePath = Join-Path $env:TEMP "sheetshelf-deploy.tar.gz"

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    $fnmNode = Get-ChildItem "$env:APPDATA\fnm\node-versions" -Filter "npm.cmd" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($fnmNode) {
        $env:PATH = "$($fnmNode.DirectoryName);$env:PATH"
    } else {
        throw "npm not found on PATH. Open a shell with fnm/Node.js configured and retry."
    }
}

Write-Host "==> Building frontend for /SheetShelf/..."
Push-Location $FrontendDir
$env:VITE_BASE_PATH = "/SheetShelf/"
try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }
} finally {
    Remove-Item Env:\VITE_BASE_PATH -ErrorAction SilentlyContinue
    Pop-Location
}

Write-Host "==> Packaging deployment bundle..."
if (Test-Path $StageDir) { Remove-Item $StageDir -Recurse -Force }
if (Test-Path $ArchivePath) { Remove-Item $ArchivePath -Force }

New-Item -ItemType Directory -Path "$StageDir\backend\app" -Force | Out-Null
New-Item -ItemType Directory -Path "$StageDir\frontend\dist" -Force | Out-Null
New-Item -ItemType Directory -Path "$StageDir\deploy" -Force | Out-Null

Copy-Item "$RepoRoot\backend\pyproject.toml" "$StageDir\backend\"
Copy-Item "$RepoRoot\backend\app\*" "$StageDir\backend\app\" -Recurse
Copy-Item "$RepoRoot\frontend\dist\*" "$StageDir\frontend\dist\" -Recurse
Copy-Item "$RepoRoot\deploy\Caddyfile" "$StageDir\deploy\"
Copy-Item "$RepoRoot\deploy\sheetshelf-backend.service" "$StageDir\deploy\"
Copy-Item "$RepoRoot\deploy\setup_droplet.sh" "$StageDir\deploy\"

# Ensure Unix line endings on shell script
$sh = (Get-Content "$StageDir\deploy\setup_droplet.sh" -Raw) -replace "`r`n", "`n"
[System.IO.File]::WriteAllText("$StageDir\deploy\setup_droplet.sh", $sh)

tar -czf $ArchivePath -C $StageDir .
if ($LASTEXITCODE -ne 0) { throw "Failed to create archive." }

Write-Host "==> Uploading to ${User}@${HostIp}..."
$sshArgs = @()
if ($KeyPath -and (Test-Path $KeyPath)) {
    $sshArgs += @("-i", $KeyPath)
}

scp @sshArgs $ArchivePath "${User}@${HostIp}:/tmp/sheetshelf-deploy.tar.gz"
if ($LASTEXITCODE -ne 0) { throw "SCP upload failed." }

Write-Host "==> Extracting and running setup_droplet.sh on droplet..."
ssh @sshArgs "${User}@${HostIp}" "mkdir -p /srv/sheetshelf && rm -rf /srv/sheetshelf/frontend/dist && tar -xzf /tmp/sheetshelf-deploy.tar.gz -C /srv/sheetshelf && rm /tmp/sheetshelf-deploy.tar.gz && chmod +x /srv/sheetshelf/deploy/setup_droplet.sh && bash /srv/sheetshelf/deploy/setup_droplet.sh"
if ($LASTEXITCODE -ne 0) { throw "Remote setup failed." }

Write-Host "==> Deployment complete! Visit https://sarrink.xyz/SheetShelf/"
