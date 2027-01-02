using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Net.Http;
using System.Windows;

namespace Isogrammer {
    // The development build uses the separate HTTPS server. Release builds
    // carry a private Node distribution and launch a loopback worker via stdin.
    internal sealed class Portable : IDisposable {
        static readonly Assembly Binary=Assembly.GetExecutingAssembly();
        internal static bool Bundled {get {return Binary.GetManifestResourceInfo("app.zip")!=null;}}
        internal static readonly string Base=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Isogrammer");
        internal static string Origin="https://localhost:3000";
        internal static bool Setup;
        Process worker;
        static string Hash(Stream stream) {
            using(var sha=SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","");
        }
        internal static string Files() {
            using(var stream=Binary.GetManifestResourceStream("app.zip")) {
                var root=Path.Combine(Base,"Releases",Hash(stream).Substring(0,24));
                var prefix=root+Path.DirectorySeparatorChar;
                stream.Position=0;
                using(var zip=new ZipArchive(stream,ZipArchiveMode.Read)) {
                    foreach(var entry in zip.Entries) {
                        string dest=Path.GetFullPath(Path.Combine(root,entry.FullName));
                        if(!dest.StartsWith(prefix,StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Invalid path");
                        string expected;
                        using(var s=entry.Open()) expected=Hash(s);
                        if(File.Exists(dest)) {
                            using(var s=File.OpenRead(dest)) if(s.Length==entry.Length && Hash(s)==expected)continue;
                            throw new InvalidDataException("应用缓存已更改，请在退出后移走此目录并重新启动："+root);
                        }
                        Directory.CreateDirectory(Path.GetDirectoryName(dest));
                        string temp=dest+"."+Guid.NewGuid().ToString("N")+".tmp";
                        using(var s=entry.Open())
                        using(var output=new FileStream(temp,FileMode.CreateNew,FileAccess.Write))s.CopyTo(output);
                        File.Move(temp,dest);
                    }
                }
                return root;
            }
        }
        internal void Start() {
            if(!Bundled)return;
            string root=Files();
            var info=new ProcessStartInfo(Path.Combine(root,"runtime","node.exe"),
                "--disable-warning=ExperimentalWarning desktop/service.mjs \""+Binary.Location+"\""){
                WorkingDirectory=root,UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true
            };
            info.EnvironmentVariables.Remove("NODE_OPTIONS");
            info.EnvironmentVariables.Remove("NODE_PATH");
            worker=Process.Start(info);
            worker.BeginErrorReadLine();
            var line=worker.StandardOutput.ReadLineAsync();
            if(!line.Wait(25000)||line.Result==null)throw new IOException("未能启动随附的本机服务。请确认磁盘空间与运行权限。");
            var fields=line.Result.Split(' ');
            int port;
            if(fields.Length!=2||!int.TryParse(fields[0],out port)||port<1024||port>65535) throw new IOException("本机服务端口异常。");
            Origin="http://127.0.0.1:"+port;
            Setup=fields[1]=="setup";
        }
        internal static void Open(string suffix) {
            Process.Start(new ProcessStartInfo(Origin+suffix){UseShellExecute=true});
        }
        public void Dispose(){
            if(worker==null)return;
            try {
                if(!worker.HasExited){
                    worker.StandardInput.Close();
                    if(!worker.WaitForExit(3500))worker.Kill();
                }
            } catch(InvalidOperationException){} finally {worker.Dispose();}
        }
        // This diagnostic has no global hotkeys, UI, registry writes or certificate setup.
        internal static int Check() {
            try {
                using(var app=new Portable()){
                    app.Start();
                    using(var http=new HttpClient(new HttpClientHandler{UseProxy=false,AllowAutoRedirect=false})){
                        http.DefaultRequestHeaders.Add("X-Isogrammer","1");
                        var body=new StringContent("{\"text\":\"adsorption\",\"action\":\"translate\"}",Encoding.UTF8,"application/json");
                        var reply=http.PostAsync(Origin+"/api/desktop",body).Result;
                        if(!reply.IsSuccessStatusCode||!reply.Content.ReadAsStringAsync().Result.Contains("吸附"))return 3;
                        if(!http.GetStringAsync(Origin+"/").Result.Contains("get-ollama"))return 4;
                        if(!http.GetStringAsync(Origin+"/pdf").Result.Contains("pdf.js"))return 5;
                        var live=new StringContent("{\"text\":\"We was ready.\",\"action\":\"polish\",\"live\":true,\"scene\":\"academic\",\"context\":{\"before\":\"First trial.\",\"after\":\"Second trial.\"}}",Encoding.UTF8,"application/json");
                        var suggestion=http.PostAsync(Origin+"/api/desktop",live).Result;
                        if(!suggestion.IsSuccessStatusCode||!suggestion.Content.ReadAsStringAsync().Result.Contains("We were ready."))return 6;
                        var pane=http.GetStringAsync(Origin+"/index.html").Result;
                        if(!pane.Contains(Binary.GetName().Version.ToString(3))||!pane.Contains("word-apply")||!pane.Contains("word-undo"))return 7;
                        if(!http.GetStringAsync(Origin+"/manuscript.html").Result.Contains("化学与化工 · 审稿模式"))return 8;
                        if(!http.GetStringAsync(Origin+"/referee.js").Result.Contains("refereeNotes"))return 9;
                        var prose=new StringContent("{\"text\":\"We conducted an investigation of water quality.\",\"action\":\"polish\",\"previewOnly\":true}",Encoding.UTF8,"application/json");
                        var polish=http.PostAsync(Origin+"/api/desktop",prose).Result;
                        if(!polish.IsSuccessStatusCode||!polish.Content.ReadAsStringAsync().Result.Contains("We investigated water quality."))return 10;
                        var lookup=new StringContent("{\"query\":\"TMP\",\"kind\":\"term\"}",Encoding.UTF8,"application/json");
                        var terms=http.PostAsync(Origin+"/api/academic-corpus",lookup).Result;
                        if(!terms.IsSuccessStatusCode||!terms.Content.ReadAsStringAsync().Result.Contains("transmembrane pressure"))return 11;
                        var link=Local.LibraryLink("We measured TMP.").Result;
                        if(link.Length!=50 || !link.StartsWith("/#"))return 12;
                    }
                }
                return 0;
            } catch(Exception e){Console.Error.WriteLine(e.Message);return 2;}
        }
    }
}
