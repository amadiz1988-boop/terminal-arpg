// Disposable SCM payload. No network, DB, service-control or account APIs.
using System;
using System.IO;
using System.Diagnostics;
using System.Security.Principal;
using System.Threading;
using System.Web.Script.Serialization;
using System.Collections.Generic;

public static class WinSwScmDummy {
    static volatile bool stopped;
    static bool WriteAllowed(string path) {
        try { File.WriteAllText(path, "isolated ACL probe"); return true; }
        catch (UnauthorizedAccessException) { return false; }
    }
    public static int Main(string[] args) {
        string root = Environment.GetEnvironmentVariable("GI_TEST_ROOT");
        if (string.IsNullOrEmpty(root) || args.Length != 2 || args[0] != "dummy") return 90;
        int pid = Process.GetCurrentProcess().Id;
        var identity = WindowsIdentity.GetCurrent();
        var groups = new List<string>();
        foreach (IdentityReference group in identity.Groups) groups.Add(group.Value);
        var result = new Dictionary<string,object> {
            {"pid",pid}, {"createdUtc",Process.GetCurrentProcess().StartTime.ToUniversalTime().ToString("o")},
            {"identity",identity.Name}, {"sid",identity.User.Value}, {"groups",groups},
            {"cwd",Environment.CurrentDirectory}, {"args",args},
            {"env",Environment.GetEnvironmentVariable("GI_TEST_ENV")},
            {"appRead",File.ReadAllText(Path.Combine(root,"app","read-proof.txt"))=="read-proof"},
            {"appWrite",WriteAllowed(Path.Combine(root,"app","deny-write.txt"))},
            {"dataWrite",WriteAllowed(Path.Combine(root,"data","allow-write.txt"))},
            {"logWrite",WriteAllowed(Path.Combine(root,"logs","allow-write.txt"))},
            {"protectedWrite",WriteAllowed(Path.Combine(root,"protected","deny-write.txt"))}
        };
        File.WriteAllText(Path.Combine(root,"data","observed-"+pid+".json"),new JavaScriptSerializer().Serialize(result));
        Console.WriteLine("GI_STDOUT_"+pid); Console.Error.WriteLine("GI_STDERR_"+pid);
        Console.CancelKeyPress += (s,e) => {
            e.Cancel = true;
            File.WriteAllText(Path.Combine(root,"data","graceful-"+pid+".txt"), DateTime.UtcNow.ToString("o"));
            stopped = true;
        };
        var clock=Stopwatch.StartNew();
        while (!stopped && clock.Elapsed.TotalSeconds < 90) {
            if (File.Exists(Path.Combine(root,"data","fail.request")) && !File.Exists(Path.Combine(root,"data","fail.observed"))) {
                File.WriteAllText(Path.Combine(root,"data","fail.observed"),pid.ToString());
                return 23;
            }
            Thread.Sleep(50);
        }
        return 0;
    }
}
