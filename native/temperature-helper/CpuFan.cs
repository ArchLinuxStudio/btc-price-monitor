using System;
using System.Reflection;
using LibreHardwareMonitor.Hardware;
using LibreHardwareMonitor.Hardware.Motherboard;

namespace CryptoTop.TemperatureHelper;

internal static class CpuFan
{
    // LHM 0.9.6 caches both the raw fan array and the public sensor values.
    // IT87XX.Update can return on an ISA timeout without touching the array.
    private static readonly FieldInfo SuperIo = typeof(Computer).Assembly
        .GetType("LibreHardwareMonitor.Hardware.Motherboard.SuperIOHardware", true)!
        .GetField("_superIO", BindingFlags.Instance | BindingFlags.NonPublic)!;
    private static readonly PropertyInfo Fans = SuperIo.FieldType.GetProperty("Fans")!;

    internal static void VerifyPinnedApi()
    {
        if (Fans.PropertyType != typeof(float?[]) || !Fans.CanRead)
            throw new InvalidOperationException("Unsupported Super I/O fan API");
    }

    internal static double? Read(IHardware controller)
    {
        if (controller.HardwareType == HardwareType.SuperIO)
        {
            // Only invalidate this process's cached tachometer readings. Never
            // touch the separate fan controls, target speeds or PWM settings.
            if (Fans.GetValue(SuperIo.GetValue(controller)) is not float?[] readings)
                return null;
            Array.Clear(readings, 0, readings.Length);
        }
        else if (controller.HardwareType != HardwareType.EmbeddedController)
            return null;

        foreach (var sensor in controller.Sensors)
            if (sensor.SensorType == SensorType.Fan)
                TemperatureSampler.ClearReading(sensor);
        controller.Update();

        string? gigabyteModel = controller.Parent is Motherboard board && board.Manufacturer == Manufacturer.Gigabyte
            ? board.SMBios.Board?.ProductName : null;
        var id = controller.Identifier.ToString();
        double? highest = null;
        foreach (var sensor in controller.Sensors)
            if (IsCandidate(sensor.SensorType, sensor.Name, sensor.Index, gigabyteModel, id))
                highest = TemperatureSampler.Highest(highest, ValidRpm(sensor.Value));
        return highest;
    }

    internal static bool IsCandidate(SensorType type, string name, int index, string? gigabyteModel, string id)
    {
        if (type != SensorType.Fan)
            return false;
        if (name is "CPU" or "CPU #1" or "CPU #2" or "CPU Fan" or "CPU Fan #1" or "CPU Fan #2" or "CPU_FAN")
            return true;

        // The Z790 D DDR4 shares the Z790 UD header layout. LHM 0.9.6
        // labels the UD's IT8689E channel 0 as CPU Fan, but leaves the D's
        // channels numbered. Keep this family mapping specific to that board.
        return gigabyteModel == "Z790 D DDR4" && id == "/lpc/it8689e/0" && index == 0 && name == "Fan #1";
    }

    internal static double? ValidRpm(float? value) => value is >= 0 and <= 60000 ? value : null;
}
