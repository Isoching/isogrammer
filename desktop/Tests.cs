using System;
using System.IO;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Threading.Tasks;
using Forms=System.Windows.Forms;

namespace Isogrammer {
    internal partial class Panel {
        static void Assert(bool value, string message) {
            if (!value) throw new Exception(message);
        }
        // An isolated fixture owned by this process. No user document, hotkey, clipboard or external focus.
        static int RunTests(Application app,string log,bool online) {
            var options=new Options();
            Assert(Options.Scene("acrord32")==5 && Options.Scene("sumatrapdf")==5 && Target.PdfApp("pdfxedit") &&
                !Target.PdfApp("msedge"),"PDF reader profiles");
            Assert(Options.Scene("outlook")==1 && Options.Scene("ms-teams")==2 && Options.Scene("weixin")==3 &&
                Options.Scene("powerpnt")==4 && Options.Scene("winword")==5, "app profiles");
            Assert(Target.Sensitive("验证码 231450") && Target.Sensitive("Password: demo") &&
                Target.Sensitive("Access token: sample") && !Target.Sensitive("We met at 2 pm.") && !Target.AllowedProcess("KeePass"), "sensitive text");
            Assert(!options.Context && !options.PanelPolish && options.Policy("winword")==0 && options.Polish.Count==0,"live opt-in");
            string[] names;
            Assert(TryExtraApps("Slack.exe, notion, slack",out names) && names.Length==2 && names[0]=="slack","custom apps");
            options.ApplyPolicy(names,3);
            Assert(options.Policy("notion")==3 && !options.Auto.Contains("slack"),"polish without selection");
            options.ApplyPolicy(new[]{"powerpnt"},4);
            Assert(options.Policy("powerpnt")==4 && options.Auto.Contains("powerpnt"),"polish with selection");
            Assert(!TryExtraApps("cmd",out names) && !TryExtraApps("winword.exe",out names) && !TryExtraApps(@"C:\bad.exe",out names),"invalid process list");
            Assert(!StableFor(true,1399) && StableFor(true,1400) && StableFor(false,300),"live debounce");
            string before,after;
            string current=Target.SentenceAt("Fig. 2 shows the results. The samples w","as heated. Then we measured flux.",true,out before,out after);
            Assert(current=="The samples was heated." && before=="Fig. 2 shows the results." && after=="Then we measured flux.","academic context");
            Assert(Target.SentenceAt("Earlier. As shown in Fig. 2, flux rose by 3.5%."," More text.",false,out before,out after)==
                "As shown in Fig. 2, flux rose by 3.5%." && before=="" && after=="","abbreviations, decimal and context disabled");
            Assert(Target.SentenceAt("Earlier. ","Now we wait.",false,out before,out after)=="Now we wait.","start of sentence");
            Assert(Target.SentenceAt("Earlier.\r\n","",true,out before,out after)=="" && before=="","paragraph boundary");
            Assert(Target.SentenceAt(new string('a',451),"",true,out before,out after)=="" && Target.ContextSlice(new string('a',300),true).Length==160 &&
                Target.ContextSlice("Password: sample",true)=="" && Target.ContextSlice("first\r\nsecond",false)=="first","bounded context");
            Assert(Target.EnglishSentence(current) && !Target.EnglishSentence("Contact me at a@b.com") &&
                !Target.EnglishSentence("这是供 Test Use 的句子"),"English live filter");
            options.Choices["chat.concise"]=3;
            Assert(options.Preferred(3)==1 && options.Preferred(4)==0, "style learning");
            var panel=new Panel(options,true);
            panel.hwnd=new WindowInteropHelper(panel).EnsureHandle();
            panel.Position();
            Assert(panel.Width>0 && panel.MaxHeight>0,"desktop placement");
            panel.Left=-5000; panel.Top=-5000;
            panel.Show();
            panel.input.Text="We have the the results.";
            panel.output.Text="We have the results.";
            panel.state.Text="本地纠错   ·   the the → the";
            panel.copy.IsEnabled=true;
            panel.UpdateLayout();
            var picture=new RenderTargetBitmap((int)panel.ActualWidth,(int)panel.ActualHeight,96,96,PixelFormats.Pbgra32);
            picture.Render(panel);
            var encoder=new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(picture));
            using (var stream=File.Create(log+".png")) encoder.Save(stream);
            panel.ShowVersions(new Answer { result="We have the results.",alternatives=new[] {
                new Alternative { result="We have the results.",strategy="自然",before=5,after=4 },
                new Alternative { result="We obtained the results.",strategy="改写",reason="改写动词",before=5,after=4 }
            }});
            panel.versions.SelectedIndex=1;
            Assert(panel.output.Text=="We obtained the results." && panel.input.Text=="We have the the results." &&
                panel.state.Text=="改写动词" && !panel.replace.IsEnabled,"version preview without replacement");
            panel.ResetResult();
            Assert(panel.versions.Visibility==Visibility.Collapsed && panel.output.Text=="","clear versions");
            if(!online)panel.Hide();
            using (var form=new Forms.Form())
            using (var field=new Forms.TextBox())
            using (var secret=new Forms.TextBox()) {
                form.StartPosition=Forms.FormStartPosition.Manual;
                form.Location=new System.Drawing.Point(-6000,-6000);
                form.ShowInTaskbar=false;
                field.Text="Check the flux.";
                secret.Text="sample"; secret.UseSystemPasswordChar=true; secret.Top=50;
                form.Controls.Add(field); form.Controls.Add(secret);
                var a=field.Handle;
                var b=secret.Handle;
                field.Select(10,4);
                app.Dispatcher.BeginInvoke(new Action(async delegate {
                    try {
                        Assert(Native.PlainEdit(a) && Native.Protected(b), "native protected field");
                        var text=await Task.Run(() => Target.ReadElement(AutomationElement.FromHandle(a),false));
                        Assert(text!=null && text.Text=="flux" && text.Writable && !text.HasContext,"editable selection");
                        var selected=await Task.Run(() => Target.ReadElement(AutomationElement.FromHandle(a),false,true));
                        Assert(selected!=null && selected.Before=="Check the" && selected.After=="." && !text.SameSnapshot(selected),"selected context");
                        var translate=await Task.Run(() => Target.ReadElement(AutomationElement.FromHandle(a),true,true,true,SelectionMode.Translate));
                        Assert(translate!=null && text.SameSnapshot(translate) && !translate.HasContext,"translation excludes context");
                        var ignored=await Task.Run(() => Target.ReadElement(AutomationElement.FromHandle(a),true,true,true,SelectionMode.Ignore));
                        Assert(ignored==null,"polish-only mode ignores selection");
                        var password=await Task.Run(() => Target.ReadElement(AutomationElement.FromHandle(b),false));
                        Assert(password==null,"password");
                        field.Select(0,5);
                        var stale=await Task.Run(() => Target.ReadElement(AutomationElement.FromHandle(a),false));
                        Assert(!text.Matches(stale),"stale selection");
                        field.Select(10,4);
                        Assert(Native.ReplaceEdit(a,"通量") && field.Text=="Check the 通量.","replace");
                        Assert(!Native.ReplaceEdit(b,"rejected") && secret.Text=="sample","password write");
                        field.Undo();
                        Assert(field.Text=="Check the flux.","undo");
                        field.Text="First. We measured flux. Last.";
                        field.Select(12,0);
                        var caret=await Task.Run(() => Target.ReadElement(AutomationElement.FromHandle(a),true,true,true));
                        Assert(caret!=null && caret.Text=="We measured flux." && caret.IsSentence && caret.IsLine && !caret.Writable &&
                            caret.Before=="First." && caret.After=="Last.","caret sentence is suggestion-only");
                        field.Text="First. We measured mass. Last.";
                        field.Select(12,0);
                        var changed=await Task.Run(() => Target.ReadElement(AutomationElement.FromHandle(a),true,true,true));
                        Assert(changed!=null && !caret.SameSnapshot(changed),"discard stale live result");
                        if (online) {
                            var response=await Local.Request("desktop",new { action="translate",scene="academic",text="adsorption" }, System.Threading.CancellationToken.None);
                            Assert(response.result=="吸附" && response.route=="local","desktop dictionary");
                            var checkedText=await Local.Request("desktop",new { action="check",text="We was ready." },System.Threading.CancellationToken.None);
                            Assert(checkedText.result=="We were ready.","desktop proofread");
                            panel.scene.SelectedIndex=5;
                            panel.input.Text="We carried out an investigation of the effect of temperature on water permeability.";
                            await panel.RunAction("check",true);
                            Assert(panel.output.Text=="We investigated the effect of temperature on water permeability." &&
                                panel.copy.IsEnabled && !panel.replace.IsEnabled && panel.state.Text.Contains("基础润色"),"style preview in the panel");
                            panel.UpdateLayout();
                            var preview=new RenderTargetBitmap((int)panel.ActualWidth,(int)panel.ActualHeight,96,96,PixelFormats.Pbgra32);
                            preview.Render(panel);
                            var screenshot=new PngBitmapEncoder();
                            screenshot.Frames.Add(BitmapFrame.Create(preview));
                            using(var stream=File.Create(log+".polish.png"))screenshot.Save(stream);
                            await panel.RunAction("polish",true);
                            Assert(panel.output.Text=="We investigated the effect of temperature on water permeability.","live polish without a spelling error");
                            await panel.RunAction("check",false);
                            Assert(panel.output.Text=="" && !panel.copy.IsEnabled && panel.state.Text.Contains("润色"),"separate proofreading action");
                        }
                        File.WriteAllText(log,"PASS profiles, preferences, sensitive fields, rendering, version preview, selection, stale selection, replacement, undo, live debounce, context bounds, caret sentence, stale live result");
                        if (online) File.AppendAllText(log,", local translation, proofreading, style preview and live polishing");
                        app.Shutdown(0);
                    } catch(Exception e) { File.WriteAllText(log,e.ToString()); app.Shutdown(1); }
                }));
                return app.Run();
            }
        }
    }
}
