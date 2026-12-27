using System;
using System.Reflection;
using System.Web.Script.Serialization;
using LibreHardwareMonitor.Hardware;

namespace CryptoTop.TemperatureHelper;

internal static class SelfTest
{
    private sealed class Reading { public float? Value { get; set; } = 52; }

    public static int Run()
    {
        Check(TemperatureSampler.IsCandidate(HardwareType.Memory, "/memory/dimm/0", SensorType.Temperature, 0, "DIMM #0"));
        for (int index = 1; index <= 5; index++)
            Check(!TemperatureSampler.IsCandidate(HardwareType.Memory, "/memory/dimm/0", SensorType.Temperature, index, "Thermal Sensor High Limit"));
        Check(!TemperatureSampler.IsCandidate(HardwareType.GpuNvidia, "/gpu-nvidia/0", SensorType.Temperature, 0, "GPU Memory"));
        Check(!TemperatureSampler.IsCandidate(HardwareType.Memory, "/ram", SensorType.Temperature, 0, "Memory"));
        Check(!TemperatureSampler.IsCandidate(HardwareType.Cpu, "/intelcpu/0", SensorType.Temperature, 2, "Core Distance to TjMax"));
        Check(TemperatureSampler.IsCandidate(HardwareType.Cpu, "/intelcpu/0", SensorType.Temperature, 0, "CPU Package"));
        Check(TemperatureSampler.ValidTemperature(float.NaN) == null);
        Check(TemperatureSampler.ValidTemperature(float.PositiveInfinity) == null);
        Check(TemperatureSampler.ValidTemperature(151) == null);
        Check(TemperatureSampler.ValidTemperature(48) == 48);
        Check(TemperatureSampler.Highest(40, 60) == 60);
        Check(TemperatureSampler.Highest(null, 60) == 60);
        Check(TemperatureSampler.Highest(null, null) == null);
        CpuFan.VerifyPinnedApi();
        foreach (var label in new[] { "CPU Fan", "CPU Fan #1", "CPU #2", "CPU", "CPU_FAN" })
            Check(CpuFan.IsCandidate(SensorType.Fan, label, 0, null, ""));
        foreach (var label in new[] { "CPU Pump", "CPU Fan #2 / Pump", "CPU Optional Fan", "Fan #1", "System Fan", "GPU Fan" })
            Check(!CpuFan.IsCandidate(SensorType.Fan, label, 0, null, ""));
        Check(!CpuFan.IsCandidate(SensorType.Control, "CPU Fan", 0, null, ""));
        Check(CpuFan.IsCandidate(SensorType.Fan, "Fan #1", 0, "Z790 D DDR4", "/lpc/it8689e/0"));
        Check(!CpuFan.IsCandidate(SensorType.Fan, "Fan #1", 1, "Z790 D DDR4", "/lpc/it8689e/0"));
        Check(!CpuFan.IsCandidate(SensorType.Fan, "Fan #1", 0, "Z790 D DDR4", "/lpc/it8792e/0"));
        Check(!CpuFan.IsCandidate(SensorType.Fan, "Fan #1", 0, "Other", "/lpc/it8689e/0"));
        Check(CpuFan.ValidRpm(0) == 0 && CpuFan.ValidRpm(1234.5f) == 1234.5);
        Check(CpuFan.ValidRpm(-1) == null && CpuFan.ValidRpm(65535) == null);
        Check(CpuFan.ValidRpm(null) == null && CpuFan.ValidRpm(float.NaN) == null);
        var stale = new Reading();
        TemperatureSampler.ClearReading(stale);
        Check(stale.Value == null); // A failed refresh cannot re-publish old data.
        var sensorType = typeof(Computer).Assembly.GetType("LibreHardwareMonitor.Hardware.Sensor", true)!;
        Check(sensorType.GetProperty("Value", BindingFlags.Instance | BindingFlags.Public)?.SetMethod != null);
        var dimmSensorType = typeof(Computer).Assembly.GetType("LibreHardwareMonitor.Hardware.Memory.Sensors.SpdThermalSensor", true)!;
        Check(dimmSensorType.GetProperty("Value", BindingFlags.Instance | BindingFlags.Public)?.SetMethod != null);
        var sample = Snapshot.Failure("driver-missing");
        var json = new JavaScriptSerializer().Serialize(sample);
        var decoded = new JavaScriptSerializer().Deserialize<Snapshot>(json);
        Check(decoded.cpuTemperatureC == null && decoded.memoryTemperatureC == null && decoded.cpuFanRpm == null);
        Check(decoded.cpuStatus == "driver-missing" && decoded.sampledAtMs > 0);
        CheckedAmdTemperature.VerifyPinnedApi();
        Check(CheckedAmdTemperature.CheckedResult(false, 0, 0, 0) == null);
        Check(CheckedAmdTemperature.CheckedResult(true, unchecked((int)0x80070005), 1, 0) == null);
        Check(CheckedAmdTemperature.CheckedResult(true, 0, 0, 0) == null);
        Check(CheckedAmdTemperature.CheckedResult(true, 0, 2, 42) == null);
        Check(CheckedAmdTemperature.CheckedResult(true, 0, 1, 0) == 0); // A successful zero is not a failed read.
        Check(CheckedAmdTemperature.CheckedResult(true, 0, 1, 0x19000000) == 0x19000000);
        Check(CheckedAmdTemperature.ZenTemperature(400u << 21) == 50);
        Check(CheckedAmdTemperature.ZenTemperature((800u << 21) | 0x80000) == 51);
        Check(CheckedAmdTemperature.CcdTemperature(0) == null);
        Check(CheckedAmdTemperature.CcdTemperature(2840) == 50);
        Console.WriteLine("Temperature helper self-tests passed.");
        return 0;
    }

    private static void Check(bool success)
    {
        if (!success)
            throw new InvalidOperationException("Temperature helper self-test failed.");
    }
}
