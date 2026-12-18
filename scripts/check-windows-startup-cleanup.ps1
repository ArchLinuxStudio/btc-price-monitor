# Executes the cleanup selector against fake COM objects. Never connects to Task Scheduler.
$ErrorActionPreference = 'Stop'
$repoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$cleanup = Join-Path $repoRoot 'native/pawnio/cleanup-tasks.ps1'
$installPath = 'C:\Program Files\Crypto Top'
$currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$otherSid = 'S-1-5-21-1000000001-1000000002-1000000003-1001'
if ($otherSid -eq $currentSid) { throw 'Fixture SID unexpectedly matches the current account.' }

function New-TaskFixture {
    param([string]$Sid = $currentSid, [switch]$OriginalUri)
    $name = 'com.cryptotop.monitor.' + $Sid
    $path = '\' + $name
    $actions = [pscustomobject]@{
        Count = 1
        Action = [pscustomobject]@{ Type = 0; Path = (Join-Path $installPath 'crypto-top-monitor.exe'); Arguments = '' }
    }
    $actions | Add-Member ScriptMethod Item {
        param($index)
        if ($index -ne 1) { throw 'Unexpected action index.' }
        return $this.Action
    }
    return [pscustomobject]@{
        Name = $name
        Path = $path
        Enabled = $true
        Definition = [pscustomobject]@{
            RegistrationInfo = [pscustomobject]@{ URI = $(if ($OriginalUri) { 'com.cryptotop.monitor/autostart/v1' } else { $path }) }
            Principal = [pscustomobject]@{ UserId = $Sid }
            Actions = $actions
        }
    }
}

$fakeFolder = [pscustomobject]@{ Tasks = @(); Deleted = [Collections.Generic.List[string]]::new() }
$fakeFolder | Add-Member ScriptMethod GetTasks {
    param($flags)
    if ($flags -ne 1) { throw 'Cleanup must enumerate hidden tasks too.' }
    return $this.Tasks
}
$fakeFolder | Add-Member ScriptMethod DeleteTask {
    param($name, $flags)
    if ($flags -ne 0) { throw 'Unexpected deletion flags.' }
    $this.Deleted.Add($name)
}
$fakeService = [pscustomobject]@{ Folder = $fakeFolder }
$fakeService | Add-Member ScriptMethod Connect { }
$fakeService | Add-Member ScriptMethod GetFolder {
    param($path)
    if ($path -ne '\') { throw 'Cleanup must stay in the root task folder.' }
    return $this.Folder
}
# This override is inherited by the child script; no real COM object can be created.
function New-Object {
    param([string]$ComObject)
    if ($ComObject -ne 'Schedule.Service') { throw 'Unexpected COM creation request.' }
    return $fakeService
}

$cases = [Collections.Generic.List[object]]::new()
function Add-Case {
    param([string]$Name, $Task, [bool]$Expected, [string]$Target = $installPath)
    $cases.Add([pscustomobject]@{ Name = $Name; Task = $Task; Expected = $Expected; Target = $Target })
}
Add-Case 'original URI' (New-TaskFixture -OriginalUri) $true
Add-Case 'registered canonical URI' (New-TaskFixture) $true
Add-Case 'another users matching product task' (New-TaskFixture -Sid $otherSid) $true
$task = New-TaskFixture
$task.Definition.Principal.UserId = [Security.Principal.WindowsIdentity]::GetCurrent().Name
Add-Case 'account-name principal resolves to matching SID' $task $true
$task = New-TaskFixture
$task.Enabled = $false
Add-Case 'disabled product task is also removed on uninstall' $task $true
$task = New-TaskFixture
$task.Definition.Actions.Action.Path = $task.Definition.Actions.Action.Path.ToLowerInvariant()
Add-Case 'Windows executable path is case insensitive' $task $true

$task = New-TaskFixture
$task.Definition.RegistrationInfo.URI = '\another-product'
Add-Case 'unrelated URI' $task $false
$task = New-TaskFixture
$task.Path = '\subfolder\' + $task.Name
Add-Case 'task outside exact root path' $task $false
$task = New-TaskFixture
$task.Name = 'com.cryptotop.monitor.backup'
$task.Path = '\' + $task.Name
$task.Definition.RegistrationInfo.URI = $task.Path
Add-Case 'product prefix without a SID' $task $false
$task = New-TaskFixture
$task.Name = 'com.cryptotop.monitor.' + $otherSid + '.backup'
Add-Case 'extra suffix after SID' $task $false
$task = New-TaskFixture
$task.Name = 'another-product.' + $currentSid
Add-Case 'another product name' $task $false
$task = New-TaskFixture
$task.Definition.Principal.UserId = $otherSid
Add-Case 'principal differs from SID in task name' $task $false
$task = New-TaskFixture
$task.Definition.Principal.UserId = ''
Add-Case 'missing principal' $task $false
$task = New-TaskFixture
$task.Definition.Actions.Count = 2
Add-Case 'additional action' $task $false
$task = New-TaskFixture
$task.Definition.Actions.Action.Type = 5
Add-Case 'non-executable action' $task $false
$task = New-TaskFixture
$task.Definition.Actions.Action.Arguments = '--unexpected'
Add-Case 'unexpected arguments' $task $false
$task = New-TaskFixture
$task.Definition.Actions.Action.Path = 'C:\Program Files\Another Crypto Top\crypto-top-monitor.exe'
Add-Case 'different installation path' $task $false

$protectedPath = 'C:\Program Files\Crypto Top Startup'
$task = New-TaskFixture
$task.Definition.Actions.Action.Path = Join-Path $protectedPath 'crypto-top-monitor.exe'
Add-Case 'custom install owns the protected action' $task $true $protectedPath
Add-Case 'another custom install cannot remove the protected action' $task $false 'D:\Other'
Add-Case 'default installation remains distinct from the protected copy' (New-TaskFixture) $false $protectedPath

foreach ($case in $cases) {
    $fakeFolder.Tasks = @($case.Task)
    $fakeFolder.Deleted.Clear()
    & $cleanup -InstallPath $case.Target
    $expectedCount = [int]$case.Expected
    if ($fakeFolder.Deleted.Count -ne $expectedCount -or
        ($case.Expected -and $fakeFolder.Deleted[0] -ne $case.Task.Name)) {
        throw ('Incorrect cleanup decision: ' + $case.Name)
    }
}
Write-Output ('Windows startup cleanup passed ' + $cases.Count + ' behavioral cases using fake COM objects. No real task was registered/deleted/run.')
