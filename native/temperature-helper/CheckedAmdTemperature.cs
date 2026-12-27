using System;
using System.Reflection;
using LibreHardwareMonitor.Hardware;

namespace CryptoTop.TemperatureHelper;

// Register addresses/conversions follow LibreHardwareMonitor's MPL-2.0 sources:
// https://github.com/LibreHardwareMonitor/LibreHardwareMonitor/tree/v0.9.6/LibreHardwareMonitorLib/Hardware/Cpu
// Copyright (C) LibreHardwareMonitor contributors and Michael Moller.
// This adapter adds checked IOCTL results without modifying the upstream library.
internal static class CheckedAmdTemperature
{
    private const BindingFlags InstanceFields = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
    private static readonly Assembly Library = typeof(Computer).Assembly;
    private static readonly MethodInfo WaitPci = StaticMethod("LibreHardwareMonitor.Hardware.Mutexes", "WaitPciBus");
    private static readonly MethodInfo ReleasePci = StaticMethod("LibreHardwareMonitor.Hardware.Mutexes", "ReleasePciBus");
    private static readonly MethodInfo SetAffinity = StaticMethod("LibreHardwareMonitor.Hardware.ThreadAffinity", "Set");

    internal static double? Read(IHardware hardware)
    {
        var wrapper = Field(hardware, "_pawnModule");
        var pawn = (LibreHardwareMonitor.PawnIo.PawnIo)(FindField(wrapper.GetType(), "_pawnIo")
            ?? FindField(wrapper.GetType(), "_pawnIO")
            ?? throw new InvalidOperationException("Unsupported AMD module API")).GetValue(wrapper)!;
        if (!pawn.IsLoaded) return null;

        var cpus = (Array)Field(hardware, "_cpuId");
        var firstCore = (Array)cpus.GetValue(0)!;
        var cpu = firstCore.GetValue(0)!;
        var affinity = (GroupAffinity)cpu.GetType().GetProperty("Affinity")!.GetValue(cpu)!;
        var previous = (GroupAffinity)SetAffinity.Invoke(null, new object[] { affinity })!;
        if (previous == GroupAffinity.Undefined) return null;
        try
        {
            if (!(bool)WaitPci.Invoke(null, new object[] { 10 })!) return null;
            try { return ReadLocked(hardware, pawn); }
            finally { ReleasePci.Invoke(null, null); }
        }
        finally { SetAffinity.Invoke(null, new object[] { previous }); }
    }

    private static double? ReadLocked(IHardware hardware, LibreHardwareMonitor.PawnIo.PawnIo pawn)
    {
        var type = hardware.GetType().Name;
        if (type == "Amd17Cpu")
        {
            // Same signed module, address and conversion as pinned LHM 0.9.6.
            // Derive directly from the checked result, avoiding a preflight/read race.
            var raw = ReadRegister(pawn, "ioctl_read_smn", 0x59800);
            double? highest = raw.HasValue ? ZenTemperature(raw.Value) : null;
            uint model = (uint)Field(hardware, "_model");
            if (model is 0x31 or 0x71 or 0x21 or 0x61 or 0x44)
            {
                uint address = model is 0x61 or 0x44 ? 0x59b08u : 0x59954u;
                for (int i = 0; i < 8; i++)
                {
                    var ccd = ReadRegister(pawn, "ioctl_read_smn", address + i * 4);
                    if (ccd.HasValue) highest = TemperatureSampler.Highest(highest, CcdTemperature(ccd.Value));
                }
            }
            return highest;
        }

        int index = (int)hardware.GetType().GetProperty("Index")!.GetValue(hardware)!;
        if (type == "Amd10Cpu")
        {
            bool useSmu = (bool)Field(hardware, "_hasSmuTemperatureRegister");
            var raw = useSmu
                ? ReadRegister(pawn, "ioctl_read_smu", 0xD8200CA4)
                : ReadRegister(pawn, "ioctl_read_miscctl", index, 0xA4);
            if (!raw.HasValue) return null;
            var sensor = (ISensor)Field(hardware, "_coreTemperature");
            // LHM 0.9.6's extended-range condition is inconsistent. Decline that
            // legacy range rather than invent an offset or accept a wrong value.
            uint family = (uint)Field(hardware, "_family");
            if ((family is 0x15 or 0x16) && (raw.Value & 0x30000) != 0) return null;
            return TemperatureSampler.ValidTemperature(((raw.Value >> 21) & 0x7FF) / 8f + sensor.Parameters[0].Value);
        }
        if (type == "Amd0FCpu")
        {
            double? highest = null;
            foreach (ISensor sensor in (Array)Field(hardware, "_coreTemperatures"))
            {
                var raw = ReadRegister(pawn, "ioctl_get_thermtrip", index, sensor.Index);
                if (raw.HasValue)
                    highest = TemperatureSampler.Highest(highest, TemperatureSampler.ValidTemperature(
                        ((raw.Value >> 16) & 0xFF) + sensor.Parameters[0].Value));
            }
            return highest;
        }
        return null;
    }

    private static uint? ReadRegister(LibreHardwareMonitor.PawnIo.PawnIo pawn, string command, params long[] input)
    {
        if (!pawn.IsLoaded) return null;
        long[] output = new long[1];
        int hr = pawn.ExecuteHr(command, input, (uint)input.Length, output, 1, out uint count);
        return CheckedResult(pawn.IsLoaded, hr, count, output[0]);
    }

    internal static uint? CheckedResult(bool loaded, int hr, uint count, long value) =>
        loaded && hr == 0 && count == 1 && value >= 0 && value <= uint.MaxValue ? (uint?)value : null;

    internal static double? ZenTemperature(uint raw) => TemperatureSampler.ValidTemperature(
        (raw >> 21) * 0.125f - ((raw & 0x80000) != 0 ? 49f : 0f));

    internal static double? CcdTemperature(uint raw)
    {
        raw &= 0xFFF;
        float value = raw * 0.125f - 305f;
        return raw > 0 && value < 125 ? TemperatureSampler.ValidTemperature(value) : null;
    }

    private static MethodInfo StaticMethod(string type, string name) =>
        Library.GetType(type, true)!.GetMethod(name, BindingFlags.Static | BindingFlags.Public)
        ?? throw new InvalidOperationException("Unsupported AMD synchronization API");

    private static FieldInfo? FindField(Type type, string name)
    {
        for (Type? current = type; current != null; current = current.BaseType)
        {
            var field = current.GetField(name, InstanceFields | BindingFlags.DeclaredOnly);
            if (field != null) return field;
        }
        return null;
    }

    private static object Field(object value, string name) =>
        FindField(value.GetType(), name)?.GetValue(value)
        ?? throw new InvalidOperationException("Unsupported AMD hardware metadata");

    internal static void VerifyPinnedApi()
    {
        foreach (var name in new[] { "Amd17Cpu", "Amd10Cpu", "Amd0FCpu" })
        {
            var type = Library.GetType("LibreHardwareMonitor.Hardware.Cpu." + name, true)!;
            var module = FindField(type, "_pawnModule") ?? throw new InvalidOperationException("Missing AMD module");
            if ((FindField(module.FieldType, "_pawnIo") ?? FindField(module.FieldType, "_pawnIO"))?.FieldType
                != typeof(LibreHardwareMonitor.PawnIo.PawnIo)) throw new InvalidOperationException("Missing PawnIO handle");
            if (FindField(type, "_cpuId") == null || type.GetProperty("Index") == null)
                throw new InvalidOperationException("Missing CPU identity");
            string[] fields = name switch
            {
                "Amd17Cpu" => new[] { "_model" },
                "Amd10Cpu" => new[] { "_family", "_hasSmuTemperatureRegister", "_coreTemperature" },
                _ => new[] { "_coreTemperatures" }
            };
            foreach (var field in fields)
                if (FindField(type, field) == null) throw new InvalidOperationException("Missing AMD thermal metadata");
        }
        if (Library.GetType("LibreHardwareMonitor.Hardware.Cpu.CpuId", true)!.GetProperty("Affinity")?.PropertyType
            != typeof(GroupAffinity)) throw new InvalidOperationException("Missing CPU affinity");
    }
}
