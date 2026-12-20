# Windows temperature and CPU fan collector

This small .NET Framework 4.7.2 x64 child process integrates the unmodified
LibreHardwareMonitorLib **0.9.6** NuGet package. The complete graph is pinned by
`packages.lock.json`; no external monitor application or WMI publisher is needed.
Runtime requires .NET Framework 4.7.2 or later (included in modern Windows 10/11). Building
uses .NET SDK 8, selected by [global.json](../../global.json) even when newer SDKs are installed. NuGet supplies the reference pack.

Build with `powershell -NoProfile -File scripts/build-temperature-helper.ps1`
from the repository root. The generated `src-tauri/resources/temperature-helper/`
folder is bundled only in Windows packages. Test without accessing hardware:

```powershell
& src-tauri/resources/temperature-helper/CryptoTop.TemperatureHelper.exe --self-test
```

`--probe` performs one read-only sample. Ordinary operation uses redirected stdin
and stdout: each `sample` line requests one JSON response. Fields are
`sampledAtMs`, nullable `cpuTemperatureC`, `memoryTemperatureC` and `cpuFanRpm`, and temperature statuses `cpuStatus` /
`memoryStatus` (`available`, `driver-missing`, `permission-required`, `unavailable`,
or `error`). The timestamp precedes hardware work. Only one background worker
samples; stdin EOF ends the process even when the worker is stalled. The Rust
parent owns deadlines, hidden process creation and restart backoff.

The helper enables CPU and memory devices before optional motherboard monitoring. The footer reports the highest
valid current temperature among the readable CPU sensors / DIMM sensors. Memory
temperature accepts only `/memory/dimm/` hardware and temperature sensor index 0.
Other DDR4/DDR5 temperature fields are **limits or resolution**, not live readings.
CPU distance-to-TjMax measurements are also excluded. Invalid and missing readings
stay null. Before each refresh, the helper clears the in-memory library readings
using the concrete sensor's public `Value` setter, preventing LHM 0.9.6's retained
value on a failed DIMM read from being published as fresh. This is not a device
write; unsupported library APIs fail closed. The dependency version is pinned to
keep that compatibility boundary explicit.

AMD temperatures use checked reads through the same signed PawnIO modules,
under LHM's PCI mutex and the selected processor's thread affinity. The adapter
requires an open module, successful HRESULT and exactly one returned register
before converting a value. This avoids LHM 0.9.6's unchecked AMD wrapper treating
an IOCTL failure as a zero-temperature reading; successful zero values remain
valid. AMD17-family control/CCD temperatures and legacy AMD10/AMD0F core readings
follow the pinned source's addresses and sensor metadata. Unknown metadata and
ambiguous legacy AMD10 extended-range values remain unavailable instead of using
an invented offset. The conversions are based on the
[upstream CPU sources](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor/tree/v0.9.6/LibreHardwareMonitorLib/Hardware/Cpu).

## CPU fan identification

`CpuFan.cs` reads motherboard Super I/O and embedded controller `Fan` sensors.
It accepts CPU labels and takes the highest valid current RPM, preserving zero.
It excludes pump, optional, system and control channels. The reader clears both
the underlying `Fans` array and the public sensor values before updating. An
[ISA timeout](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor/blob/v0.9.6/LibreHardwareMonitorLib/Hardware/Motherboard/Lpc/IT87XX.cs#L441-L495)
can otherwise reuse stale values. No fan control is requested.

One provisional mapping covers Gigabyte Z790 D DDR4 with `/lpc/it8689e/0`.
The [board manual](https://download.gigabyte.com/FileList/Manual/mb_manual_z790-ud-series_1206_e.pdf#page=5)
shows the Z790 UD family layout. LHM 0.9.6 [maps the UD and UD AC CPU fan to index 0](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor/blob/v0.9.6/LibreHardwareMonitorLib/Hardware/Motherboard/SuperIOHardware.cs#L2269-L2298)
but leaves the D DDR4 channels numbered. Only this model and controller can
use index 0 labeled `Fan #1`. Verify against the firmware's CPU_FAN reading on
the target machine. Other anonymous motherboard channels remain unavailable.

## Driver and access

CPU MSR and DIMM SMBus reads require the **PawnIO** driver, supplied by the main
Windows application installer as a separate unmodified official dependency.
The helper checks installation and actual device access before opening hardware.
It never installs a driver, starts a service, prompts for UAC, changes permissions,
or disables any Windows protection. Missing driver and denied access are distinct
statuses. Windows release builds request administrator rights automatically;
debug builds retain ordinary privileges for non-disruptive tests. A detected driver still does not guarantee every DIMM has
a temperature sensor or that every chipset's SMBus is supported.

The installer source is the [official PawnIO project](https://pawnio.eu/); integration uses
LHM's signed modules and does not use WinRing0. See `THIRD-PARTY-NOTICES.md` and
`licenses/` for package licensing and exact source locations.
