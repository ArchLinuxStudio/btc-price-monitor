# Embedded by the Windows drawing sync adapter. Exit codes only, no credentials.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
foreach ($module in 'Microsoft.PowerShell.Security', 'Microsoft.PowerShell.Utility') {
    Import-Module (Join-Path $PSHOME "Modules/$module/$module.psd1") -Force
}

function Test-LocalDirectory {
    param([string]$Path)
    if ($Path -notmatch '^[a-z]:\\' -or $Path.Substring(2).Contains(':')) { return $false }
    try {
        $dir = [IO.DirectoryInfo]::new($Path)
        if ([IO.DriveInfo]::new($dir.Root.FullName).DriveType -ne 'Fixed') { return $false }
        while ($null -ne $dir) {
            if (!$dir.Exists -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return $false }
            $dir = $dir.Parent
        }
        return $true
    } catch { return $false }
}

function Test-OfficialCli {
    param([string]$Path)
    $signature = Get-AuthenticodeSignature -LiteralPath $Path
    if ($signature.Status -ne 'Valid' -or $signature.SignatureType -ne 'Authenticode') { return $false }
    $signer = $signature.SignerCertificate
    if ($signer.GetNameInfo('SimpleName', $false) -ne 'GitHub, Inc.') { return $false }
    # Authenticode verifies the timestamp. Also require a machine-trusted
    # chain, independent of certificates imported in the user's profile.
    $chain = [Security.Cryptography.X509Certificates.X509Chain]::new($true)
    try {
        $chain.ChainPolicy.VerificationFlags = 'IgnoreNotTimeValid'
        $chain.ChainPolicy.RevocationMode = 'NoCheck'
        if (!$chain.Build($signer)) { return $false }
    } finally { $chain.Dispose() }
    $info = [Diagnostics.FileVersionInfo]::GetVersionInfo($Path)
    return $info.OriginalFilename -eq 'gh.exe' -and $info.ProductName -eq 'GitHub CLI'
}

function Install-VerifiedCli {
    param([string]$Source, [string]$Cache)
    if (!(Test-LocalDirectory ([IO.Path]::GetDirectoryName($Cache)))) { throw 'Invalid parent' }
    $null = [IO.Directory]::CreateDirectory($Cache)
    if (!(Test-LocalDirectory $Cache)) { throw 'Invalid cache' }
    $target = [IO.Path]::Combine($Cache, 'gh.exe')
    $temporary = [IO.Path]::Combine($Cache, ([guid]::NewGuid().ToString('N') + '.exe'))
    try {
        # Write a fresh file inheriting the protected directory's permissions.
        # Verify these exact bytes before publishing, even if PATH changes.
        $inputFile = [IO.File]::OpenRead($Source)
        try {
            if ($inputFile.Length -gt 128MB) { return $false }
            $outputFile = [IO.File]::Open($temporary, 'CreateNew', 'Write', 'None')
            try { $inputFile.CopyTo($outputFile) } finally { $outputFile.Dispose() }
        } finally { $inputFile.Dispose() }
        if (!(Test-OfficialCli $temporary)) { return $false }
        if ([IO.File]::Exists($target)) {
            if ([IO.File]::GetAttributes($target) -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked cache' }
            if ((Get-FileHash -LiteralPath $target).Hash -eq (Get-FileHash -LiteralPath $temporary).Hash) { return $true }
            # Windows PowerShell otherwise converts $null to an empty path.
            [IO.File]::Replace($temporary, $target, [Management.Automation.Language.NullString]::Value)
        } else {
            [IO.File]::Move($temporary, $target)
        }
        return $true
    } finally {
        if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
    }
}

# Refresh registry PATH values so installing gh after opening the app works.
$paths = @([Environment]::GetEnvironmentVariable('Path', 'Machine'),
           [Environment]::GetEnvironmentVariable('Path', 'User'),
           $env:CRYPTOTOP_SEARCH_PATH)
$seen = @{}
$failure = 2
foreach ($item in ($paths -join ';').Split(';')) {
    $dir = $item.Trim().Trim('"').Replace('/', '\')
    if (!$dir -or $seen[$dir]) { continue }
    $seen[$dir] = $true
    if (!(Test-LocalDirectory $dir)) { continue }
    $candidate = [IO.Path]::Combine($dir, 'gh.exe')
    if (![IO.File]::Exists($candidate)) { continue }
    try {
        if ([IO.File]::GetAttributes($candidate) -band [IO.FileAttributes]::ReparsePoint) { continue }
        if (Install-VerifiedCli $candidate $env:CRYPTOTOP_GH_DIR) { exit 0 }
        $failure = 3
    } catch { $failure = 4 }
}
exit $failure
