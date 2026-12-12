$ErrorActionPreference = 'Stop'
$ProjectRoot = 'C:\Projects\Riskly'
$PatchRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$Manifest = Get-Content (Join-Path $PatchRoot 'manifest.json') -Raw | ConvertFrom-Json
$Log = [System.Collections.Generic.List[string]]::new()
$BackupRoot = Join-Path $ProjectRoot ('.riskly-m4-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
$Applied = @()
try {
    $Log.Add('========== RISKLY M4 SAFE APPLY ==========')
    if (!(Test-Path $ProjectRoot -PathType Container)) { throw "Project directory not found: $ProjectRoot" }
    foreach ($item in $Manifest.files) {
        $target = Join-Path $ProjectRoot $item.path
        $source = Join-Path (Join-Path $PatchRoot 'files') $item.path
        if (!(Test-Path $target -PathType Leaf)) { throw "Required target is missing: $($item.path)" }
        if (!(Test-Path $source -PathType Leaf)) { throw "Patch file is missing: $($item.path)" }
        $actual = (Get-FileHash $target -Algorithm SHA256).Hash
        if ($actual -ne $item.expected_source_sha256) { throw "Source changed since patch preparation; refusing to overwrite: $($item.path) (actual $actual)" }
        $patchHash = (Get-FileHash $source -Algorithm SHA256).Hash
        if ($patchHash -ne $item.updated_sha256) { throw "Patch integrity check failed: $($item.path)" }
    }
    New-Item -ItemType Directory -Path $BackupRoot -Force | Out-Null
    foreach ($item in $Manifest.files) {
        $target = Join-Path $ProjectRoot $item.path
        $backup = Join-Path $BackupRoot $item.path
        $source = Join-Path (Join-Path $PatchRoot 'files') $item.path
        New-Item -ItemType Directory -Path (Split-Path $backup -Parent) -Force | Out-Null
        Copy-Item $target $backup
        Copy-Item $source $target -Force
        $Applied += $item.path
        $verified = (Get-FileHash $target -Algorithm SHA256).Hash
        if ($verified -ne $item.updated_sha256) { throw "Post-copy verification failed: $($item.path)" }
        $Log.Add("APPLIED & VERIFIED: $($item.path)")
    }
    $Log.Add("BACKUP: $BackupRoot")
    $Log.Add('STATUS: SUCCESS')
}
catch {
    $Log.Add("ERROR: $($_.Exception.Message)")
    if (Test-Path $BackupRoot) {
        foreach ($rel in $Applied) {
            $backup = Join-Path $BackupRoot $rel
            $target = Join-Path $ProjectRoot $rel
            if (Test-Path $backup) { Copy-Item $backup $target -Force; $Log.Add("RESTORED: $rel") }
        }
        $Log.Add("ROLLBACK BACKUP: $BackupRoot")
    }
    $Log.Add('STATUS: FAILED — no further changes should be made until reviewed')
}
$Log | Set-Clipboard
$Log
