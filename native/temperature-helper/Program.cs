using System;
using System.Threading;
using System.Web.Script.Serialization;

namespace CryptoTop.TemperatureHelper;

internal static class Program
{
    private static int Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--self-test")
            return SelfTest.Run();
        if (args.Length == 1 && args[0] == "--probe")
        {
            using var sampler = new TemperatureSampler();
            Write(sampler.Sample());
            return 0;
        }
        if (args.Length != 0)
            return 2;

        // The foreground thread owns stdin lifetime. EOF terminates this process
        // even if a third-party hardware call stalls on the background worker.
        // Only one request may be pending, and only this worker touches hardware.
        var requests = new SemaphoreSlim(0, 1);
        var worker = new Thread(() =>
        {
            using var sampler = new TemperatureSampler();
            while (true)
            {
                requests.Wait();
                try { Write(sampler.Sample()); }
                catch (System.IO.IOException) { return; }
            }
        }) { IsBackground = true, Name = "temperature-reader" };
        worker.Start();
        string? line;
        while ((line = Console.ReadLine()) != null)
        {
            if (line != "sample")
                return 2;
            try { requests.Release(); }
            catch (SemaphoreFullException) { return 2; }
        }
        return 0;
    }

    private static void Write(Snapshot snapshot)
    {
        Console.WriteLine(new JavaScriptSerializer().Serialize(snapshot));
        Console.Out.Flush();
    }
}
