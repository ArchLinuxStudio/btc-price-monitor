param([Parameter(Mandatory = $true)][string]$InstallPath)
$ErrorActionPreference = 'Stop'
$expected = [IO.Path]::GetFullPath((Join-Path $InstallPath 'crypto-top-monitor.exe'))
function Test-TaskPrincipal {
    param($identity, $sid)
    try {
        if ($identity -match '^S-1-') {
            $resolved = [Security.Principal.SecurityIdentifier]::new($identity).Value
        } else {
            $resolved = [Security.Principal.NTAccount]::new($identity).Translate([Security.Principal.SecurityIdentifier]).Value
        }
        return $resolved -eq $sid
    } catch { return $false }
}
$scheduler = New-Object -ComObject 'Schedule.Service'
$scheduler.Connect()
$folder = $scheduler.GetFolder('\')
foreach ($task in @($folder.GetTasks(1))) {
    if ($task.Name -notmatch '^com\.cryptotop\.monitor\.(S-1-\d+(?:-\d+)+)$') { continue }
    try { $sid = [Security.Principal.SecurityIdentifier]::new($Matches[1]).Value } catch { continue }
    $expectedTaskPath = '\com.cryptotop.monitor.' + $sid
    if (![StringComparer]::OrdinalIgnoreCase.Equals($task.Path, $expectedTaskPath)) { continue }
    $definition = $task.Definition
    # Task Scheduler replaces the source URI with the registered task path.
    if ($definition.RegistrationInfo.URI -ne 'com.cryptotop.monitor/autostart/v1' -and
        ![StringComparer]::OrdinalIgnoreCase.Equals($definition.RegistrationInfo.URI, $expectedTaskPath)) { continue }
    if (!(Test-TaskPrincipal $definition.Principal.UserId $sid)) { continue }
    if ($definition.Actions.Count -ne 1) { continue }
    $action = $definition.Actions.Item(1)
    if ($action.Type -ne 0) { continue }
    if (![string]::IsNullOrEmpty($action.Arguments)) { continue }
    if (![StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath($action.Path), $expected)) { continue }
    $folder.DeleteTask($task.Name, 0)
}
