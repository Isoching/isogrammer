using System;
using System.Linq;
using System.IO;
using System.Reflection;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Threading;
using System.Windows.Controls;
using Forms=System.Windows.Forms;
[assembly: AssemblyVersion("1.4.7.0")]
[assembly: AssemblyProduct("Isogrammer Desktop")]

namespace Isogrammer {
    internal partial class Panel {
        IntPtr hwnd;
        Forms.NotifyIcon tray;
        readonly DispatcherTimer poll = new DispatcherTimer { Interval=TimeSpan.FromMilliseconds(350) };
        readonly DispatcherTimer updates = new DispatcherTimer { Interval=TimeSpan.FromSeconds(20) };
        readonly DispatcherTimer typing = new DispatcherTimer { Interval=TimeSpan.FromMilliseconds(750) };
        readonly Stopwatch stable = new Stopwatch();
        const string Shortcuts="QWEAR";
        bool quitting, paused, busy, loading, autoVisible, reading, accepted, checking;
        Target target, pending, last;
        Alternative[] alternatives;
        string revision="", action="";
        int epoch, captureEpoch;
        CancellationTokenSource cancel;

        [STAThread] public static int Main(string[] args) {
            try {
                if(Portable.Bundled && args.Length==1) {
                    if(args[0]=="--check-package")return Portable.Check();
                    if(args[0]=="--extension"||args[0]=="--prepare-word"||args[0]=="--register-word")return WordSetup.Run(args[0]);
                }
                var app=new Application { ShutdownMode=ShutdownMode.OnExplicitShutdown };
                if (args.Length==2 && (args[0]=="--self-test" || args[0]=="--local-test")) {
                    using(var service=new Portable()) {
                        if(args[0]=="--local-test")service.Start();
                        return RunTests(app,args[1],args[0]=="--local-test");
                    }
                }
                bool first;
                using (var mutex=new Mutex(true,"Local\\Isogrammer.Desktop.1",out first)) {
                    if (!first) { MessageBox.Show("Isogrammer 已在运行。请双击任务栏托盘中的紫色图标。","Isogrammer"); return 0; }
                    using(var service=new Portable()){
                        service.Start();
                        var panel=new Panel(Options.Load(),false);
                        app.MainWindow=panel;
                        panel.Initialize();
                        app.Run();
                    }
                    GC.KeepAlive(mutex);
                }
                return 0;
            } catch (Exception e) {
                if (args.Length==2 && (args[0]=="--self-test" || args[0]=="--local-test")) File.WriteAllText(args[1],e.ToString());
                else MessageBox.Show("启动失败，请检查 Windows .NET Framework 和本机服务。\n" + e.Message,"Isogrammer");
                return 1;
            }
        }

        void Initialize() {
            hwnd=new WindowInteropHelper(this).EnsureHandle();
            HwndSource.FromHwnd(hwnd).AddHook(Hotkey);
            Register();
            var menu=new Forms.ContextMenuStrip();
            menu.Items.Add("打开写作助手",null,delegate { Manual(); });
            menu.Items.Add("PDF 划词翻译",null,delegate { OpenPdf(); });
            if(Portable.Bundled) {
                menu.Items.Add("模型与 Word 设置",null,delegate { OpenDesk("/#setup"); });
                menu.Items.Add("学术润色与版本对比",null,delegate { OpenDesk("/#academic"); });
                menu.Items.Add("化工术语与句式库",null,delegate { OpenDesk("/#library"); });
                menu.Items.Add("全文润色",null,delegate { OpenDesk("/#document"); });
                menu.Items.Add("学术审阅与引用",null,delegate { OpenDesk("/index.html"); });
            }
            menu.Items.Add("设置与应用权限",null,delegate { Manual(); ToggleSettings(); });
            var pause=new Forms.ToolStripMenuItem("暂停全局功能") { CheckOnClick=true };
            pause.CheckedChanged += delegate { paused=pause.Checked; pending=last=null; HidePanel(); Register(); };
            menu.Items.Add(pause);
            menu.Items.Add("退出 Isogrammer",null,delegate { Quit(); });
            System.Drawing.Icon icon;
            using (var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("logo.png"))
            using (var bmp=new System.Drawing.Bitmap(stream)) {
                var handle=bmp.GetHicon();
                icon=(System.Drawing.Icon)System.Drawing.Icon.FromHandle(handle).Clone();
                DestroyIcon(handle);
            }
            tray=new Forms.NotifyIcon { Icon=icon, Text="Isogrammer · 双击打开写作助手", ContextMenuStrip=menu, Visible=true };
            tray.DoubleClick += delegate { Manual(); };
            poll.Tick += delegate { Probe(); };
            typing.Tick += delegate {
                typing.Stop();
                if (!busy && !loading && IsVisible && !autoVisible && target==null && input.Text.Length>=5 &&
                    editor.IsVisible && !Target.Sensitive(input.Text)) StartAction(
                        options.PanelPolish && input.Text.Length<=450 && Target.EnglishSentence(input.Text)?"polish":"check",true);
            };
            updates.Tick += delegate { CheckUpdate(false); };
            updates.Start(); poll.Start();
            CheckUpdate(false);
            if(Portable.Setup) OpenDesk("/#setup"); else Manual();
        }
        void OpenDesk(string suffix) {
            try { Portable.Open(suffix); }
            catch { Manual(); notice.Text="请在浏览器打开 "+Portable.Origin+suffix; }
        }

        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr handle);
        async void OpenLibrary() {
            string original=input.Text;
            try {
                string suffix=String.IsNullOrWhiteSpace(original)?"/#library":await Local.LibraryLink(original);
                if(original!=input.Text || !IsVisible)return;
                Portable.Open(suffix);
                if(target!=null || autoVisible)HidePanel();
                else Hide();
            } catch {
                notice.Text="未能匹配原文。请从托盘打开化工术语与句式库。";
            }
        }
        void OpenPdf() {
            try {
                Portable.Open("/pdf");
                if (String.IsNullOrEmpty(input.Text) && !busy) HidePanel();
            } catch { notice.Text="请在浏览器打开 "+Portable.Origin+"/pdf"; }
        }
        void Register() {
            if (testing) return;
            string missing="";
            uint mods = options.Modifier=="Ctrl + Alt"?3u:options.Modifier=="Ctrl + Shift"?6u:1u;
            for (int i=0;i<Shortcuts.Length;i++) {
                Native.UnregisterHotKey(hwnd,71+i);
                if (!paused && !Native.RegisterHotKey(hwnd,71+i,mods|0x4000u,Shortcuts[i])) missing += " " + Shortcuts[i];
            }
            if (missing.Length>0) notice.Text="快捷键占用" + missing + "，可在设置中更换组合键";
        }
        IntPtr Hotkey(IntPtr h,int msg,IntPtr w,IntPtr l,ref bool handled) {
            if (msg==0x312 && !paused && w.ToInt32()>=71 && w.ToInt32()<71+Shortcuts.Length) {
                handled=true;
                int id=w.ToInt32()-71;
                if (id==3) Manual();
                else Capture(id==4?5:id);
            }
            return IntPtr.Zero;
        }
        void Quit() {
            quitting=true; Cancel();
            poll.Stop(); typing.Stop(); updates.Stop();
            for (int i=0;i<Shortcuts.Length;i++) Native.UnregisterHotKey(hwnd,71+i);
            if (tray!=null) { tray.Visible=false; tray.Dispose(); }
            Application.Current.Shutdown();
        }
        void Manual() {
            if (paused) notice.Text="全局快捷键和自动功能已暂停";
            captureEpoch++;
            if (settings.Visibility==Visibility.Visible) ToggleSettings();
            if (target!=null || autoVisible) Clear();
            autoVisible=false;
            Reveal(true);
        }
        void HidePanel() {
            captureEpoch++;
            if (settings.Visibility==Visibility.Visible) ToggleSettings();
            Clear(); Hide();
        }
        void Clear() {
            loading=true; target=null; autoVisible=false; input.Clear(); loading=false;
            source.Text="选中文字后按快捷键，或粘贴到这里";
            Cancel(); ResetResult();
        }
        void ResetResult() {
            alternatives=null; versions.ItemsSource=null; versions.Visibility=Visibility.Collapsed;
            output.Clear(); copy.IsEnabled=false; replace.IsEnabled=false; accepted=false;
            state.Text="粘贴英文查看基础建议，点「润色」优化整句";
        }
        void SelectVersion() {
            int index=versions.SelectedIndex;
            if(alternatives==null || index<0 || index>=alternatives.Length)return;
            var version=alternatives[index];
            output.Text=version.result;
            state.Text=version.reason;
        }
        void ShowVersions(Answer answer) {
            if(answer.alternatives==null || answer.alternatives.Length<2 ||
                answer.alternatives.Any(v=>v==null || String.IsNullOrWhiteSpace(v.result)) ||
                answer.alternatives[0].result!=answer.result)return;
            alternatives=answer.alternatives;
            versions.ItemsSource=alternatives.Select((v,i)=>String.Format("版本 {0}   ·   {1}   {2} → {3} 词",i+1,v.strategy,v.before,v.after)).ToArray();
            versions.Visibility=Visibility.Visible;
            versions.SelectedIndex=0;
        }
        void Cancel() {
            typing.Stop();
            epoch++;
            if (cancel!=null) { cancel.Cancel(); cancel=null; }
            progress.Visibility=Visibility.Hidden; busy=false;
        }
        void Edited() {
            if (loading) return;
            if (IsActive) autoVisible=false;
            Cancel(); ResetResult();
            if (target!=null && input.Text!=target.Text) {
                target=null; source.Text="输入已修改，只可复制结果";
            }
            if (IsActive && target==null && !testing) {
                typing.Interval=TimeSpan.FromMilliseconds(options.PanelPolish?1400:750);
                typing.Start();
            }
        }

        async void Capture(int tool) {
            IntPtr w=Native.GetForegroundWindow();
            if (w==hwnd) { if (editor.IsVisible) StartAction(tools[tool],false); return; }
            string name=Native.ProcessName(w);
            if (options.Block.Contains(name) || !Target.AllowedProcess(name)) return;
            int ticket=++captureEpoch;
            bool sentence=tools[tool]=="polish" || tools[tool]=="rewrite";
            bool context=sentence && options.Context;
            var item=await Task.Run(() => Target.Capture(w,sentence,context,sentence));
            if (ticket!=captureEpoch || Native.GetForegroundWindow()!=w || paused || options.Block.Contains(name)) return;
            if (target==null && !String.IsNullOrWhiteSpace(input.Text)) {
                Reveal(true);
                state.Text="已保留草稿，请先复制或清空，再读取新选区";
                return;
            }
            if (item==null) {
                Manual();
                scene.SelectedIndex=Options.Scene(name);
                source.Text=Target.PdfApp(name)?"未读取到选区，请点右上角 PDF 打开文件。":"未读取到可用选区，请手动粘贴普通文字";
                return;
            }
            ShowTarget(item,tools[tool],false);
        }

        internal static bool StableFor(bool polish,long milliseconds) {
            return milliseconds>=(polish?1400:300);
        }
        async void Probe() {
            if (reading || paused || (options.Auto.Count==0 && options.Polish.Count==0) ||
                (IsVisible && !autoVisible) || IsActive || settings.IsVisible) return;
            IntPtr window=Native.GetForegroundWindow();
            string name=Native.ProcessName(window);
            bool selection=options.Auto.Contains(name);
            bool polish=options.Polish.Contains(name);
            bool enabled=(selection || polish) && !options.Block.Contains(name);
            bool live=polish || options.Live.Contains(name);
            bool context=polish && options.Context;
            if (window==hwnd) return;
            if (!enabled) { if (autoVisible) HidePanel(); pending=last=null; return; }
            int ticket=captureEpoch;
            reading=true;
            try {
                var candidate=await Task.Run(() => Target.Capture(window,live,context,polish,selection?SelectionMode.Translate:SelectionMode.Ignore));
                if (ticket!=captureEpoch || paused || (IsVisible && !autoVisible) || IsActive || settings.IsVisible ||
                    options.Policy(name)<=0 || Native.GetForegroundWindow()!=window) return;
                if (candidate!=null && candidate.IsLine && polish && !Target.EnglishSentence(candidate.Text)) candidate=null;
                if (candidate==null) { pending=last=null; if (autoVisible) HidePanel(); return; }
                if (candidate.SameSnapshot(last)) return;
                if (autoVisible) HidePanel();
                if (!candidate.SameSnapshot(pending)) {
                    pending=candidate; last=null; stable.Restart(); return;
                }
                if(!StableFor(polish && candidate.IsLine,stable.ElapsedMilliseconds))return;
                last=candidate; pending=null;
                ShowTarget(candidate,candidate.IsLine?(polish?"polish":"check"):"translate",true);
            } finally { reading=false; }
        }
        void ShowTarget(Target item,string tool,bool automatic) {
            if (settings.Visibility==Visibility.Visible) ToggleSettings();
            Cancel(); ResetResult();
            target=item; loading=true;
            input.Text=item.Text;
            scene.SelectedIndex=Options.Scene(item.AppName);
            style.SelectedIndex=options.Preferred(scene.SelectedIndex);
            source.Text=item.AppName+"   ·   "+(Target.PdfApp(item.AppName)?"PDF 选区 · 只读":
                item.IsSentence?"当前句 · 仅建议":item.IsLine?"当前行 · 仅建议":item.Writable?"当前选区":"当前选区 · 仅复制")+
                (item.HasContext?" · 含邻近文字":"");
            loading=false; autoVisible=automatic;
            if (!item.IsLine || !automatic) Reveal(!automatic);
            StartAction(tool,automatic);
        }

        async void StartAction(string tool,bool automatic) {
            await RunAction(tool,automatic);
        }
        async Task RunAction(string tool,bool automatic) {
            string text=input.Text;
            Cancel(); ResetResult();
            if (String.IsNullOrWhiteSpace(text)) { state.Text="请先选择或输入文字"; return; }
            if (text.Length>4000 || Target.Sensitive(text)) { state.Text="请使用 4,000 字以内的非敏感文字"; return; }
            if (!automatic) autoVisible=false;
            int ticket=epoch;
            var controller=new CancellationTokenSource();
            cancel=controller; busy=true;
            action=tool;
            var original=target;
            progress.Visibility=Visibility.Visible;
            state.Text=tool=="check"?"正在检查英文…":tool=="polish"?"正在润色句子…":"正在本机处理…";
            Answer preview=null;
            try {
                bool pdfSelection=original!=null && Target.PdfApp(original.AppName) && tool=="translate";
                bool live=automatic && tool=="polish";
                bool useContext=options.Context && original!=null && original.HasContext && (tool=="polish" || tool=="rewrite");
                var payload=new { action=tool, text=text, scene=pdfSelection?"pdf":Options.Scenes[scene.SelectedIndex], style=Options.Styles[style.SelectedIndex],
                    live=live, context=useContext?new { before=original.Before,after=original.After }:null,
                    dialect=options.British?"en-GB":"en-US" };
                Answer answer=null;
                bool panelCheck=automatic && original==null && tool=="check";
                // Typing in the panel may use local rules, but never starts a model
                // without opt-in. External applications keep their own permissions.
                if(panelCheck || (!automatic && tool=="polish")) {
                    preview=await Local.Request("desktop",new {action="polish",previewOnly=true,text=text,
                        scene=payload.scene,style=payload.style,dialect=payload.dialect},controller.Token);
                    if(ticket!=epoch)return;
                    if(!String.IsNullOrWhiteSpace(preview.result)) {
                        if(panelCheck) {
                            answer=preview;
                            action=tool="polish";
                        } else {
                            output.Text=preview.result;
                            copy.IsEnabled=true;
                            state.Text="基础润色已就绪，可复制 · 本机模型正在优化整句…";
                        }
                    } else preview=null;
                }
                try { if(answer==null)answer=await Local.Request("desktop",payload,controller.Token); }
                catch(ModelUnavailable) { if(!live)throw; }
                if(answer==null) {
                    controller.Token.ThrowIfCancellationRequested();
                    action=tool="check";
                    answer=await Local.Request("desktop",new {action=tool,text=text,scene=payload.scene,dialect=payload.dialect},controller.Token);
                }
                if (ticket!=epoch) return;
                if (automatic && original!=null && !IsActive && Native.GetForegroundWindow()!=original.Window) { HidePanel(); return; }
                if (automatic && original!=null && original.IsLine) {
                    bool withContext=options.Context && live;
                    var now=await Task.Run(()=>Target.Capture(original.Window,true,withContext,live,SelectionMode.Ignore));
                    if(ticket!=epoch)return;
                    if(!original.SameSnapshot(now) || Native.GetForegroundWindow()!=original.Window) { last=null; HidePanel(); return; }
                }
                if (String.IsNullOrWhiteSpace(answer.result) || answer.result==text) {
                    state.Text=tool=="check"?"未发现明显错误 · 点「润色」可优化句式和措辞":
                        tool=="polish"?"建议保留原句 · 想换个说法可点「改写」":"建议保留原文";
                    if (automatic && original!=null && original.IsLine) HidePanel();
                    return;
                }
                if (automatic && original!=null && original.IsLine) Reveal(false);
                output.Text=answer.result;
                copy.IsEnabled=true;
                replace.IsEnabled=target!=null && target.Writable && tool!="draft" && tool!="suggest";
                replace.Content=target!=null && !Native.PlainEdit(target.Edit)?"粘贴替换":"替换选区";
                replace.ToolTip="确认后仅替换原选区。粘贴替换会将结果放入剪贴板。";
                var route=answer.route=="fast"?"快速模型":answer.route=="main"?"主模型":tool=="check"?"本地纠错":
                    tool=="polish"?"基础润色":"离线词典";
                state.Text=(live && tool=="check"?"AI 暂不可用 · ":"")+route+"  ·  "+(answer.notes!=null && answer.notes.Length>0?
                    String.Join("   ",answer.notes.Take(2)):"请核对结果后再使用");
                if(panelCheck)state.Text+="  点「润色」可用本机模型优化整句。";
                if(!automatic && (tool=="polish" || tool=="rewrite")) ShowVersions(answer);
            } catch (Exception error) {
                if (ticket!=epoch) return;
                state.Text=error is InvalidOperationException?error.Message:"无法完成请求，请检查本机服务后重试";
                if(preview!=null && output.Text==preview.result)state.Text="已保留基础润色 · "+state.Text;
                if (automatic && original!=null && original.IsLine) HidePanel();
            } finally {
                if (ticket==epoch) { progress.Visibility=Visibility.Hidden; busy=false; cancel=null; }
                controller.Dispose();
            }
        }
        void Adopt() {
            if (action=="polish" && !accepted) { accepted=true; options.Accept(scene.SelectedIndex,style.SelectedIndex); }
        }
        void CopyResult() {
            if (String.IsNullOrEmpty(output.Text)) return;
            try { Clipboard.SetText(output.Text); Adopt(); state.Text="已复制，请在目标位置粘贴"; }
            catch { state.Text="剪贴板暂不可用，请稍后再试"; }
        }
        async void Replace() {
            var saved=target;
            if (saved==null || !saved.Writable || busy || !replace.IsEnabled || String.IsNullOrEmpty(output.Text)) return;
            int ticket=epoch;
            replace.IsEnabled=false;
            autoVisible=false;
            try {
                if (!Native.SetForegroundWindow(saved.Window)) throw new InvalidOperationException();
                await Task.Delay(120);
                if (ticket!=epoch || !await Task.Run(() => saved.StillSelected()) || ticket!=epoch ||
                    Native.GetForegroundWindow()!=saved.Window || Keyboard.Modifiers!=ModifierKeys.None) throw new InvalidOperationException();
                if (Native.PlainEdit(saved.Edit)) {
                    if (Native.Pid(saved.Edit)!=saved.Pid || !Native.ReplaceEdit(saved.Edit,output.Text)) throw new InvalidOperationException();
                } else {
                    Clipboard.SetText(output.Text);
                    if (Native.GetForegroundWindow()!=saved.Window || Keyboard.Modifiers!=ModifierKeys.None) throw new InvalidOperationException();
                    Forms.SendKeys.SendWait("^v");
                }
                Adopt(); HidePanel();
            } catch {
                if (ticket==epoch) { state.Text="原选区不可用，请复制结果并手动粘贴"; Reveal(false); }
            }
        }

        async void CheckUpdate(bool manual) {
            if (checking) return;
            checking=true;
            try {
                using (var timeout=new CancellationTokenSource(4000)) {
                    var info=await Local.Request("version",null,timeout.Token);
                    bool changed=revision!="" && info.revision!=revision;
                    revision=info.revision;
                    var current=Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
                    build.Text="桌面 "+current+"   ·   本机服务 "+info.version+"   ·   "+revision.Substring(0,6);
                    if (changed) notice.Text="本机服务已更新，下次操作使用新版本";
                    if (new Version(info.version)<new Version(current)) notice.Text="请先将本机服务升级到 "+current;
                    if (new Version(info.version)>new Version(current)) notice.Text="发现更新，请重新打开桌面启动器";
                }
            } catch { build.Text="请先启动 Isogrammer 本机服务"; if (manual || revision=="") notice.Text=build.Text; }
            finally { checking=false; }
        }
    }
}
