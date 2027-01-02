using System;
using System.IO;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using System.Linq;

namespace Isogrammer {
    public class Options {
        public string Modifier = "Alt";
        public bool British, Learn = true, Context, PanelPolish;
        public List<string> Auto = new List<string>();
        public List<string> Live = new List<string>();
        public List<string> Polish = new List<string>();
        public List<string> ExtraApps = new List<string>();
        public List<string> Block = new List<string>();
        public Dictionary<string,int> Choices = new Dictionary<string,int>();
        internal static readonly string[] Styles = { "natural", "concise", "polite" };
        internal static readonly string[] Scenes = { "general", "email", "teams", "chat", "slides", "academic" };
        internal static string FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Isogrammer", "desktop-preferences.json");
        internal static Options Load() {
            try {
                var saved = new JavaScriptSerializer().Deserialize<Options>(File.ReadAllText(FileName));
                if (saved.Auto != null && saved.Live != null && saved.Block != null && saved.Choices != null) {
                    if(saved.Polish==null) saved.Polish=new List<string>();
                    if(saved.ExtraApps==null) saved.ExtraApps=new List<string>();
                    return saved;
                }
            } catch { }
            return new Options();
        }
        internal bool Save() {
            try {
                Directory.CreateDirectory(Path.GetDirectoryName(FileName));
                File.WriteAllText(FileName, new JavaScriptSerializer().Serialize(this));
                return true;
            } catch { return false; }
        }
        internal static int Scene(string name) {
            if (Target.PdfApp(name)) return 5;
            switch (name) {
                case "outlook": case "olk": case "hxoutlook": case "thunderbird": return 1;
                case "teams": case "ms-teams": case "wxwork": case "slack": case "dingtalk": case "feishu": case "lark": return 2;
                case "wechat": case "weixin": case "wechatappex": case "telegram": case "whatsapp": case "discord": return 3;
                case "powerpnt": case "wpp": return 4;
                case "winword": case "wps": return 5;
                default: return 0;
            }
        }
        internal int Policy(string name) {
            if(Block.Contains(name)) return -1;
            if(Polish.Contains(name)) return Auto.Contains(name)?4:3;
            return Auto.Contains(name)?(Live.Contains(name)?2:1):0;
        }
        internal void ApplyPolicy(string[] apps,int level) {
            if(level<0){Block.AddRange(apps);return;}
            if(level==1||level==2||level==4) Auto.AddRange(apps);
            if(level==2) Live.AddRange(apps);
            if(level==3||level==4) Polish.AddRange(apps);
        }
        int Count(int scene, int style) {
            int count;
            return Choices.TryGetValue(Scenes[scene] + "." + Styles[style], out count) ? count : 0;
        }
        internal int Preferred(int scene) {
            if (!Learn) return 0;
            var index = Enumerable.Range(0, Styles.Length).OrderByDescending(i => Count(scene, i)).First();
            return Count(scene, index) >= 2 ? index : 0;
        }
        internal void Accept(int scene, int style) {
            if (!Learn) return;
            Choices[Scenes[scene] + "." + Styles[style]] = Math.Min(500, Count(scene, style) + 1);
            Save();
        }
    }

    public class Answer {
        public string version, revision, result, error, route;
        public string[] notes;
        public Alternative[] alternatives;
    }
    public class Alternative {
        public string result, strategy, reason;
        public int before, after;
    }

    internal class ModelUnavailable : InvalidOperationException {
        internal ModelUnavailable() : base("请在模型与 Word 设置中启用本机模型，或先使用英文纠错。") {}
    }
    internal static class Local {
        static readonly HttpClient http = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false }) {
            BaseAddress = new Uri(Portable.Origin+"/api/"), Timeout = TimeSpan.FromSeconds(190)
        };
        static Local() { http.DefaultRequestHeaders.Add("X-Isogrammer", "1"); }
        // Reuse the one-time loopback selection store. Never send manuscript
        // text in a launch argument, a URL or the system clipboard.
        internal static async Task<string> LibraryLink(string text) {
            var json=new JavaScriptSerializer();
            using(var message=new HttpRequestMessage(HttpMethod.Post,"mac/manuscript")) {
                message.Headers.Add("Origin",Portable.Origin);
                message.Content=new StringContent(json.Serialize(new {text,action="library"}),Encoding.UTF8,"application/json");
                using(var response=await http.SendAsync(message).ConfigureAwait(false)) {
                    response.EnsureSuccessStatusCode();
                    var body=await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                    var id=json.Deserialize<Dictionary<string,string>>(body)["id"];
                    if(id.Length!=48 || !id.All(Uri.IsHexDigit))throw new InvalidDataException();
                    return "/#"+id;
                }
            }
        }
        internal static async Task<Answer> Request(string path, object payload, CancellationToken token) {
            var serializer = new JavaScriptSerializer();
            using (var message = new HttpRequestMessage(payload == null ? HttpMethod.Get : HttpMethod.Post, path)) {
                if (payload != null) message.Content = new StringContent(serializer.Serialize(payload), Encoding.UTF8, "application/json");
                using (var response = await http.SendAsync(message, token)) {
                    var answer = serializer.Deserialize<Answer>(await response.Content.ReadAsStringAsync());
                    if (!response.IsSuccessStatusCode) {
                        if(response.StatusCode==System.Net.HttpStatusCode.ServiceUnavailable)throw new ModelUnavailable();
                        if (answer != null && !String.IsNullOrWhiteSpace(answer.error) && answer.error.Any(c => c >= 0x4e00))
                            throw new InvalidOperationException(answer.error);
                        throw new InvalidOperationException("本机服务未能完成处理，请检查模型与服务版本。");
                    }
                    if (answer == null || answer.revision == null) throw new InvalidOperationException("请先更新本机 Isogrammer 服务。");
                    return answer;
                }
            }
        }
    }
}
