# Offline discovery checks. Only stage files in a new test folder, never run gh.
param([string]$SignedCli)
$ErrorActionPreference = 'Stop'
$source = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot '../src-tauri/windows/prepare-github-cli.ps1')
$end = $source.IndexOf('# Refresh registry PATH')
if ($end -lt 0) { throw 'CLI preparation entry point not found.' }
. ([scriptblock]::Create($source.Substring(0, $end)))

foreach ($dir in @('.', '..', 'tools', 'D:relative', '\\server\share', '\\?\C:\tools')) {
    if (Test-LocalDirectory $dir) { throw 'Unexpected non-local or relative CLI path.' }
}
$probe = Join-Path ([IO.Path]::GetTempPath()) ('crypto top ' + [guid]::NewGuid().ToString('N'))
$null = New-Item -Path $probe -ItemType Directory
$cache = Join-Path $probe 'crypto-top-gh'
$target = Join-Path $cache 'gh.exe'
$invalid = Join-Path $probe 'gh.exe'
try {
    if (!(Test-LocalDirectory $probe)) { throw 'Local folder with spaces rejected.' }
    [IO.File]::WriteAllText($invalid, 'invalid executable')
    if (Install-VerifiedCli $invalid $cache) { throw 'Unsigned executable accepted.' }
    if (Install-VerifiedCli (Join-Path $PSHOME 'powershell.exe') $cache) { throw 'Unrelated executable accepted.' }
    if (Test-Path -LiteralPath $target) { throw 'Untrusted files were published.' }
    if ($SignedCli) {
        if (!(Install-VerifiedCli $SignedCli $cache)) { throw 'Signed CLI could not be prepared.' }
        $expected = (Get-FileHash -LiteralPath $SignedCli).Hash
        if (Install-VerifiedCli $invalid $cache) { throw 'Invalid replacement accepted.' }
        if ((Get-FileHash -LiteralPath $target).Hash -ne $expected) { throw 'Existing copy changed after rejection.' }
        [IO.File]::WriteAllText($target, 'outdated test copy')
        if (!(Install-VerifiedCli $SignedCli $cache) -or (Get-FileHash -LiteralPath $target).Hash -ne $expected) {
            throw 'Outdated copy was not replaced.'
        }
    }
} finally {
    [IO.File]::Delete($invalid)
    [IO.File]::Delete($target)
    if ([IO.Directory]::Exists($cache)) { [IO.Directory]::Delete($cache) }
    [IO.Directory]::Delete($probe)
}
Write-Output 'GitHub CLI path and publisher checks passed. No CLI was executed.'
