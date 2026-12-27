using System;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using LibreHardwareMonitor.Hardware;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

namespace CryptoTop.TemperatureHelper;

internal sealed class TemperatureSampler : IDisposable
{
    private Computer? computer;
    private DateTime nextOpenAttempt;

    public Snapshot Sample()
    {
        var sample = new Snapshot();
        try
        {
            // Check the registry afresh so installing the driver can recover on
            // the next request. No service/driver installation or elevation here.
            if (!IsDriverInstalled())
                return Snapshot.Failure("driver-missing");
            var accessError = CheckDriverAccess();
            if (accessError != null)
                return Snapshot.Failure(accessError);

            if (computer == null)
            {
                if (DateTime.UtcNow < nextOpenAttempt)
                    return Snapshot.Failure("error");
                nextOpenAttempt = DateTime.UtcNow.AddSeconds(30);
                computer = new Computer { IsCpuEnabled = true, IsMemoryEnabled = true };
                computer.Open();
                // Initialize optional motherboard monitoring separately. Unsupported
                // boards must not take down an already working temperature reader.
                try { computer.IsMotherboardEnabled = true; }
                catch { /* No readable fan controller. */ }
            }

            foreach (var hardware in computer.Hardware)
                ReadHardware(hardware, sample);
            if (sample.cpuTemperatureC.HasValue)
                sample.cpuStatus = "available";
            if (sample.memoryTemperatureC.HasValue)
                sample.memoryStatus = "available";
            return sample;
        }
        catch
        {
            Dispose();
            return new Snapshot
            {
                sampledAtMs = sample.sampledAtMs,
                cpuStatus = "error",
                memoryStatus = "error"
            };
        }
    }

    private static bool IsDriverInstalled()
    {
        using var registry = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64);
        using var key = registry.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PawnIO");
        return Version.TryParse(key?.GetValue("DisplayVersion") as string, out _)
            && LibreHardwareMonitor.PawnIo.PawnIo.IsInstalled;
    }

    private static string? CheckDriverAccess()
    {
        // Match LHM's device-open flags. Check effective device access rather
        // than guessing from the account's group membership; never change ACLs.
        using var handle = CreateFile(@"\\?\GLOBALROOT\Device\PawnIO", 3, 3, IntPtr.Zero, 3, 128, IntPtr.Zero);
        if (!handle.IsInvalid)
            return null;
        return Marshal.GetLastWin32Error() == 5 ? "permission-required" : "error";
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern SafeFileHandle CreateFile(string name, uint desiredAccess, uint shareMode,
        IntPtr securityAttributes, uint creationDisposition, uint flags, IntPtr templateFile);

    private static void ReadHardware(IHardware hardware, Snapshot sample)
    {
        var kind = hardware.HardwareType;
        if (kind == HardwareType.Motherboard)
        {
            foreach (var controller in hardware.SubHardware)
            {
                try { sample.cpuFanRpm = Highest(sample.cpuFanRpm, CpuFan.Read(controller)); }
                catch { /* A failed controller contributes no readings this cycle. */ }
            }
            return;
        }
        if (kind != HardwareType.Cpu && kind != HardwareType.Memory)
            return;
        try
        {
            if (kind == HardwareType.Cpu && hardware.GetType().Name.StartsWith("Amd", StringComparison.Ordinal))
            {
                // LHM's AMD Execute wrapper returns zero-filled buffers on IOCTL
                // failure. Never publish those unchecked library temperatures.
                sample.cpuTemperatureC = Highest(sample.cpuTemperatureC, CheckedAmdTemperature.Read(hardware));
                return;
            }
            // LHM 0.9.6 DIMM updates retain the previous Value when a read fails.
            // Clear only the library's in-memory reading before refresh. The
            // public Value setter is on an internal concrete Sensor class; this
            // pinned reflection does not issue any hardware write/control call.
            foreach (var sensor in hardware.Sensors.Where(sensor => IsCandidate(hardware, sensor)))
                ClearReading(sensor);
            hardware.Update();
            foreach (var sensor in hardware.Sensors.Where(sensor => IsCandidate(hardware, sensor)))
            {
                double? value = ValidTemperature(sensor.Value);
                if (kind == HardwareType.Cpu)
                    sample.cpuTemperatureC = Highest(sample.cpuTemperatureC, value);
                else
                    sample.memoryTemperatureC = Highest(sample.memoryTemperatureC, value);
            }
        }
        catch
        {
            if (kind == HardwareType.Cpu)
                sample.cpuStatus = "error";
            else
                sample.memoryStatus = "error";
        }
        foreach (var child in hardware.SubHardware)
            ReadHardware(child, sample);
    }

    private static bool IsCandidate(IHardware hardware, ISensor sensor) => IsCandidate(
        hardware.HardwareType, hardware.Identifier.ToString(), sensor.SensorType, sensor.Index, sensor.Name);

    internal static bool IsCandidate(HardwareType hardwareType, string identifier,
        SensorType sensorType, int index, string name)
    {
        if (sensorType != SensorType.Temperature)
            return false;
        if (hardwareType == HardwareType.Memory)
            return identifier.StartsWith("/memory/dimm/", StringComparison.Ordinal) && index == 0;
        return hardwareType == HardwareType.Cpu
            && name.IndexOf("Distance", StringComparison.OrdinalIgnoreCase) < 0
            && name.IndexOf("Limit", StringComparison.OrdinalIgnoreCase) < 0;
    }

    internal static void ClearReading(object sensor)
    {
        var property = sensor.GetType().GetProperty("Value", BindingFlags.Instance | BindingFlags.Public);
        if (property?.SetMethod == null)
            throw new InvalidOperationException("Unsupported temperature sensor API");
        property.SetValue(sensor, null);
        if (sensor is ISensor hardwareSensor)
            hardwareSensor.ValuesTimeWindow = TimeSpan.Zero;
    }

    internal static double? ValidTemperature(float? value) => value.HasValue
        && !float.IsNaN(value.Value) && !float.IsInfinity(value.Value)
        && value >= -20 && value <= 150 ? (double?)value.Value : null;

    internal static double? Highest(double? first, double? second) =>
        first.HasValue && second.HasValue ? Math.Max(first.Value, second.Value) : first ?? second;

    public void Dispose()
    {
        var old = computer;
        computer = null;
        try { old?.Close(); }
        catch { /* OS process teardown also releases device handles. */ }
    }
}
