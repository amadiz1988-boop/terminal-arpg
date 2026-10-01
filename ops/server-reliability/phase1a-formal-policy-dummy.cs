// Appended to the accepted Phase1TokenProbe source for an isolated executable.
// No ports, game operations, group membership or service-control APIs.
public static class FormalPolicyDummy {
  public static int Main(string[] args) {
    string root=System.Environment.GetEnvironmentVariable("GI_TEST_ROOT");
    if(string.IsNullOrEmpty(root))return 90;
    var serializer=new System.Web.Script.Serialization.JavaScriptSerializer();
    var input=serializer.Deserialize<ProbeInput>(System.IO.File.ReadAllText(System.IO.Path.Combine(root,"app","probe.json")));
    int pid=System.Diagnostics.Process.GetCurrentProcess().Id;
    object proof=Phase1TokenProbe.Current(input.reads,input.writes);
    var result=new System.Collections.Generic.Dictionary<string,object>();
    result["pid"]=pid;result["access"]=proof;
    System.IO.File.WriteAllText(System.IO.Path.Combine(root,"data","observed-"+pid+".json"),serializer.Serialize(result));
    bool stop=false;
    System.Console.CancelKeyPress+=(s,e)=>{e.Cancel=true;stop=true;};
    var clock=System.Diagnostics.Stopwatch.StartNew();
    while(!stop && clock.Elapsed.TotalSeconds<90) {
      if(System.IO.File.Exists(System.IO.Path.Combine(root,"data","fail.request"))) {
        System.IO.File.WriteAllText(System.IO.Path.Combine(root,"data","fail.observed"),pid.ToString());
        return 23;
      }
      System.Threading.Thread.Sleep(50);
    }
    return 0;
  }
  public class ProbeInput {public string[] reads;public string[] writes;}
}
