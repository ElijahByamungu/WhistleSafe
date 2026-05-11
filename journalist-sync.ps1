param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$DecryptArgs
)

$ErrorActionPreference = "Stop"

if (-not $DecryptArgs -or $DecryptArgs.Count -eq 0) {
    Write-Host "Usage:"
    Write-Host "  .\journalist-sync.ps1 list"
    Write-Host "  .\journalist-sync.ps1 read <codename>"
    Write-Host "  .\journalist-sync.ps1 files <codename>"
    Write-Host "  .\journalist-sync.ps1 reply <codename> ""message"""
    exit 1
}

$containerName = "whistlesafe-whistlesafe-1"
$containerDbPath = "/app/data/whistlesafe.db"
$localDbPath = "data/whistlesafe.db"
$command = $DecryptArgs[0].ToLower()

Write-Host "Syncing latest database from Docker container..."
docker cp "${containerName}:${containerDbPath}" $localDbPath

Write-Host "Running journalist CLI: $($DecryptArgs -join ' ')"
python journalist-cli\decrypt.py @DecryptArgs

if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}

# `reply` mutates the DB locally; push it back so the website can show it.
if ($command -eq "reply") {
    Write-Host "Uploading updated database back to Docker container..."
    docker cp $localDbPath "${containerName}:${containerDbPath}"
}
