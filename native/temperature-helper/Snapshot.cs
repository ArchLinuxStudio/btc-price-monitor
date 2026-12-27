using System;

namespace CryptoTop.TemperatureHelper;

internal sealed class Snapshot
{
    public long sampledAtMs { get; set; } = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    public double? cpuTemperatureC { get; set; }
    public double? cpuFanRpm { get; set; }
    public double? memoryTemperatureC { get; set; }
    public string cpuStatus { get; set; } = "unavailable";
    public string memoryStatus { get; set; } = "unavailable";

    internal static Snapshot Failure(string status) => new Snapshot
    {
        cpuStatus = status,
        memoryStatus = status
    };
}
