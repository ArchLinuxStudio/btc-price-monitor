# Verifies Task Scheduler definitions in memory. Never registers/deletes/runs a task.
$ErrorActionPreference = 'Stop'
$repoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$source = Get-Content -LiteralPath (Join-Path $repoRoot 'src-tauri/src/autostart/windows_task.rs') -Raw
$embedded = [regex]::Match($source, '(?s)const SCRIPT: &str = r#"(.*?)"#;').Groups[1].Value
if (!$embedded) { throw 'Missing embedded startup script.' }
$tokens = $null; $errors = $null
$null = [Management.Automation.Language.Parser]::ParseInput($embedded, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
foreach ($file in @('native/pawnio/cleanup-tasks.ps1', 'scripts/prepare-pawnio.ps1')) {
    $null = [Management.Automation.Language.Parser]::ParseFile((Join-Path $repoRoot $file), [ref]$tokens, [ref]$errors)
    if ($errors.Count) { throw ($errors | Out-String) }
}
$body = [regex]::Match($embedded, '(?m)^try \{\r?\n    \$operation')
if (!$body.Success) { throw 'Missing startup script entry point.' }
$definitions = $embedded.Substring(0, $body.Index)
. ([scriptblock]::Create($definitions))

# Exercise the real guard before substituting nonexistent fixture files.
$custom = 'D:\Crypto Top\crypto-top-monitor.exe'
try {
    Assert-ProtectedExecutable $custom
    throw 'A custom install must not be scheduled directly.'
} catch {
    if ($_.Exception.Message -ne 'AUTOSTART_REPAIR') { throw }
}

$machine = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
$version = $machine.OpenSubKey('SOFTWARE\Microsoft\Windows\CurrentVersion')
try { $programFiles = $version.GetValue('ProgramFilesDir') }
finally { $version.Dispose(); $machine.Dispose() }
$protected = Join-Path $programFiles 'Crypto Top Startup\crypto-top-monitor.exe'
$standard = Join-Path $programFiles 'Crypto Top\crypto-top-monitor.exe'
foreach ($owner in @($null, '', 'D:\Crypto Top', 'D:\Other\crypto-top-monitor.exe', ($custom + '.old'))) {
    if ((Resolve-StartupExecutable $custom $owner) -ne $custom) {
        throw 'A missing or mismatched owner redirected an unrelated installation.'
    }
}
foreach ($direct in @($standard, $protected)) {
    if ((Resolve-StartupExecutable $direct $custom) -ne $direct) {
        throw 'A protected executable was redirected by another installation.'
    }
}
$unrelated = 'D:\Crypto Top\other.exe'
if ((Resolve-StartupExecutable $unrelated $unrelated) -ne $unrelated) {
    throw 'The owner value must not redirect another executable.'
}
$resolved = Resolve-StartupExecutable $custom ($custom.ToUpperInvariant())
if ($resolved -ne $protected) { throw 'The matching custom install did not resolve to the fixed protected copy.' }

# Override only filesystem preflight; fixture paths deliberately do not exist.
function Assert-ProtectedExecutable { param($exe) $script:checkedPath = $exe }
$service = New-Object -ComObject 'Schedule.Service'
$service.Connect()
$folder = [pscustomobject]@{ Task = $null }
$folder | Add-Member ScriptMethod RegisterTaskDefinition {
    param($name, $definition, $flags, $user, $password, $logon, $sddl)
    if ($null -ne $password -or $flags -ne 0x16 -or $logon -ne 3) { throw 'Unexpected registration contract.' }
    $script:definition = $definition
    $script:permissions = New-Object Security.AccessControl.RawSecurityDescriptor($sddl)
    $this.Task = [pscustomobject]@{ Path = '\' + $name; Enabled = $definition.Settings.Enabled; Definition = $definition }
}
$folder | Add-Member ScriptMethod GetTask {
    param($name)
    if ($null -ne $this.Task -and $this.Task.Path -ne ('\' + $name)) { throw 'Unexpected task lookup.' }
    return $this.Task
}
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$path = 'C:\Program Files\' + [char]0x6D4B + [char]0x8BD5 + ' & $cash`'' Top\crypto-top-monitor.exe'
Register-ProductTask $service $folder ('com.cryptotop.monitor.' + $sid) $sid $path
if ($script:permissions.Owner.Value -ne 'S-1-5-32-544') { throw 'Task owner must be Administrators.' }
$userAce = @($script:permissions.DiscretionaryAcl | Where-Object { $_.SecurityIdentifier.Value -eq $sid })
if ($userAce.Count -ne 1 -or $userAce[0].AccessMask -ne 0x1200A9) { throw 'Unelevated user must have only read/execute access.' }
[xml]$xml = $script:definition.XmlText
if ($xml.Task.Actions.Exec.Command -ne $path -or $script:checkedPath -ne $path) { throw 'Executable path was not preserved as data.' }
if ($xml.Task.Principals.Principal.RunLevel -ne 'HighestAvailable' -or
    $xml.Task.Principals.Principal.LogonType -ne 'InteractiveToken' -or
    $xml.Task.Triggers.LogonTrigger.UserId -ne $sid -or
    $xml.Task.Settings.ExecutionTimeLimit -ne 'PT0S') { throw 'Invalid login task definition.' }
$taskPath = '\com.cryptotop.monitor.' + $sid
$task = Get-ProductTask $folder ('com.cryptotop.monitor.' + $sid)
# Registration normalizes URI to the registered task path. An unregistered
# NewTask definition alone does not exercise the real readback contract.
$script:definition.RegistrationInfo.URI = $taskPath
Assert-OwnedTask $task $sid
if (!(Test-CurrentTask $task $sid $path)) { throw 'Valid task rejected.' }
$script:definition.RegistrationInfo.URI = 'com.cryptotop.monitor/autostart/v1'
Assert-OwnedTask $task $sid
$script:definition.RegistrationInfo.URI = $taskPath
function Assert-RejectedTask {
    param($candidate, $expectedSid)
    $rejected = $false
    try { Assert-OwnedTask $candidate $expectedSid } catch { $rejected = $true }
    if (!$rejected) { throw 'Unrelated or modified task was accepted.' }
}
$task.Path = '\unrelated-task'
Assert-RejectedTask $task $sid
$task.Path = $taskPath
$script:definition.RegistrationInfo.URI = '\unrelated-task'
Assert-RejectedTask $task $sid
$script:definition.RegistrationInfo.URI = $taskPath
$script:definition.Principal.UserId = 'S-1-5-18'
Assert-RejectedTask $task $sid
$script:definition.Principal.UserId = $sid
$script:definition.Actions.Item(1).Path = 'C:\Program Files\Other\other.exe'
Assert-RejectedTask $task $sid
$script:definition.Actions.Item(1).Path = $path
$script:definition.Actions.Item(1).Arguments = '--unexpected'
Assert-RejectedTask $task $sid
$script:definition.Actions.Item(1).Arguments = ''
$task.Enabled = $false
if (Test-CurrentTask $task $sid $path) { throw 'Disabled task reported enabled.' }
$task.Enabled = $true
$failed = $false
try { $null = Test-CurrentTask $task $sid 'C:\wrong.exe' } catch { $failed = $true }
if (!$failed) { throw 'Stale task path accepted.' }

# Build an in-memory COM definition for a D: install and read it back from
# both the interactive installation and the copy launched at logon.
$name = 'com.cryptotop.monitor.' + $sid
Register-ProductTask $service $folder $name $sid $resolved
$task = Get-ProductTask $folder $name
Assert-OwnedTask $task $sid
$action = $task.Definition.Actions.Item(1)
if ($script:checkedPath -ne $protected -or $action.Path -ne $protected -or
    $action.WorkingDirectory -ne [IO.Path]::GetDirectoryName($protected)) {
    throw 'The custom install task must use the protected executable and working directory.'
}
foreach ($running in @($custom, $protected)) {
    $target = Resolve-StartupExecutable $running $custom
    if (!(Test-CurrentTask $task $sid $target)) { throw 'Custom install task did not read back as enabled.' }
}
$action.WorkingDirectory = [IO.Path]::GetDirectoryName($custom)
$failed = $false
try { $null = Test-CurrentTask $task $sid $protected } catch { $failed = $true }
if (!$failed) { throw 'The protected task accepted a custom working directory.' }
Write-Output 'Windows startup paths, COM definitions, normalized/legacy URI readback, ownership rejection, escaping and script parsing passed. No task was registered.'
