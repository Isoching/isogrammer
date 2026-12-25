using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Linq;
using System.Windows.Automation;
using System.Windows.Automation.Text;

namespace Isogrammer {
    internal static class Native {
        [DllImport("user32.dll", SetLastError=true)] internal static extern bool RegisterHotKey(IntPtr hwnd, int id, uint mods, uint key);
        [DllImport("user32.dll")] internal static extern bool UnregisterHotKey(IntPtr hwnd, int id);
        [DllImport("user32.dll")] internal static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] internal static extern bool SetForegroundWindow(IntPtr hwnd);
        [DllImport("user32.dll")] internal static extern bool IsChild(IntPtr parent, IntPtr child);
        [DllImport("user32.dll")] internal static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
        [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder cls, int n);
        [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr w, string l, uint flags, uint timeout, out IntPtr result);
        [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int index);
        internal static readonly int OwnPid = Process.GetCurrentProcess().Id;
        internal static int Pid(IntPtr window) { int pid; GetWindowThreadProcessId(window, out pid); return pid; }
        internal static string ProcessName(IntPtr window) {
            try { using (var p = Process.GetProcessById(Pid(window))) return p.ProcessName.ToLowerInvariant(); }
            catch { return ""; }
        }
        internal static bool PlainEdit(IntPtr handle) {
            if (handle == IntPtr.Zero) return false;
            var name = new StringBuilder(180);
            GetClassName(handle, name, name.Capacity);
            return name.ToString().Equals("Edit", StringComparison.OrdinalIgnoreCase) ||
                name.ToString().StartsWith("WindowsForms10.EDIT.", StringComparison.OrdinalIgnoreCase);
        }
        internal static bool Protected(IntPtr handle) {
            if(handle==IntPtr.Zero || (GetWindowLong(handle,-16) & 0x20)==0)return false;
            var cls=new StringBuilder(128);
            GetClassName(handle,cls,cls.Capacity);
            return PlainEdit(handle) || cls.ToString().StartsWith("RichEdit",StringComparison.OrdinalIgnoreCase);
        }
        // EM_REPLACESEL applies only to the checked standard edit control. No simulated typing.
        internal static bool ReplaceEdit(IntPtr edit, string value) {
            IntPtr result;
            return PlainEdit(edit) && (GetWindowLong(edit, -16) & 0x820) == 0 &&
                SendMessageTimeout(edit, 0xC2, new IntPtr(1), value, 2, 900, out result) != IntPtr.Zero;
        }
    }

    internal enum SelectionMode { Manual, Translate, Ignore }

    internal sealed class Target {
        internal static readonly string[] PdfReaders = { "acrord32", "acrobat", "foxitpdfreader", "foxitreader",
            "foxitpdfeditor", "pdfxedit", "sumatrapdf", "zotero", "drawboardpdf", "wpspdf" };
        internal static bool PdfApp(string name) { return Array.IndexOf(PdfReaders, name) >= 0; }
        internal IntPtr Window, Edit;
        internal string AppName, Text, Before="", After="";
        internal int Pid;
        internal bool IsLine, Writable, IsSentence;
        internal bool HasContext { get { return Before.Length>0 || After.Length>0; } }
        int[] identity;
        AutomationElement element;
        TextPatternRange range;

        internal static bool AllowedProcess(string name) {
            return !String.IsNullOrEmpty(name) && !Regex.IsMatch(name,
                @"^(?:isogrammer.*|credentialuiBroker|consent|logonui|keepass.*|1password.*|bitwarden.*|lastpass.*|dashlane.*|protonpass.*|cmd|powershell.*|pwsh|windowsterminal|mstsc|conhost|mintty|putty|wsl|ssh)$",
                RegexOptions.IgnoreCase);
        }

        internal static bool Sensitive(string s) {
            return Regex.IsMatch(s, @"(?:密码|验证码|动态口令|安全码|助记词|\b(?:password|passcode|otp|one[- ]time code|verification code|api[_ -]?key|access[_ -]?token|client[_ -]?secret|cvv|cvc)\b\s*(?:[:=：]|is\b|\d)|\bbearer\s+[\w.-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY|^\s*[\d -]{4,20}\s*$|(?<!\d)(?:\d[ -]?){13,19}(?!\d))", RegexOptions.IgnoreCase);
        }

        static bool SafeElement(AutomationElement el) {
            var info=el.Current;
            return info.IsEnabled && !info.IsPassword && !Native.Protected(new IntPtr(info.NativeWindowHandle)) &&
                !Regex.IsMatch((info.AutomationId??"")+" "+(info.ClassName??""),
                @"password|passcode|one[-_]?time|(?:^|[-_ ])otp|cvv|cvc|card[-_]?number|credit[-_]?card|securetext|密码|验证码",RegexOptions.IgnoreCase);
        }

        // Some Office surfaces render an editor in a child WebView process.
        // Require a real child window of the foreground app. Such selections are copy-only.
        static bool OwnsFocus(AutomationElement el, IntPtr window, string name) {
            if(el.Current.ProcessId==Native.Pid(window))return true;
            if(name!="olk" && name!="ms-teams" && name!="teams" && name!="outlook" && name!="winword" && name!="powerpnt") return false;
            // DOM edit nodes usually have no native HWND. Only accept an ancestor
            // in the same renderer process that is a child of this Office window.
            var node=el;
            int pid=el.Current.ProcessId;
            for(int depth=0;depth<12 && node!=null && node.Current.ProcessId==pid;depth++) {
                var handle=new IntPtr(node.Current.NativeWindowHandle);
                if(handle!=IntPtr.Zero) return Native.Pid(handle)==pid && Native.IsChild(window,handle) &&
                    Native.ProcessName(handle)=="msedgewebview2";
                node=TreeWalker.RawViewWalker.GetParent(node);
            }
            return false;
        }

        // Never select or copy text as a means of reading it. A caret request is
        // restricted to an editable field and a bounded sentence or line.
        internal static Target Capture(IntPtr window, bool live, bool context=false, bool sentence=false, SelectionMode selection=SelectionMode.Manual) {
            try {
                if (window == IntPtr.Zero || window != Native.GetForegroundWindow()) return null;
                var name = Native.ProcessName(window);
                if (!AllowedProcess(name) || Native.Pid(window) == Native.OwnPid) return null;
                var el = AutomationElement.FocusedElement;
                if (el == null || !SafeElement(el) || !OwnsFocus(el,window,name)) return null;
                bool pdf = PdfApp(name);
                bool child=el.Current.ProcessId!=Native.Pid(window);
                var target = ReadElement(el,live && !pdf,context && !pdf,sentence,selection);
                // A structured document may expose TextPattern only on the
                // enclosing document. Never climb out of a protected/editable field.
                object available;
                var type=el.Current.ControlType;
                if (target==null && (type==ControlType.Text || type==ControlType.Pane || type==ControlType.Custom) &&
                    !el.TryGetCurrentPattern(TextPattern.Pattern,out available)) {
                    var node=el;
                    for (int depth=0; depth<5 && target==null; depth++) {
                        node=TreeWalker.ControlViewWalker.GetParent(node);
                        if (node==null || node.Current.ProcessId!=el.Current.ProcessId || !SafeElement(node)) break;
                        if (node.Current.ControlType==ControlType.Edit || node.Current.ControlType==ControlType.Document) {
                            target=ReadElement(node,live && !pdf,context && !pdf,sentence,selection);
                            if(target!=null)target.Writable=false;
                            break;
                        }
                    }
                }
                if (target == null || Native.GetForegroundWindow() != window || !el.Current.HasKeyboardFocus) return null;
                if (pdf || child) target.Writable=false;
                target.Window = window;
                target.AppName = name;
                target.Pid = Native.Pid(window);
                return target;
            } catch { return null; }
        }

        const int ContextLimit=160, SentenceLimit=450;
        static string Nearby(TextPatternRange selection,bool left,int max) {
            try {
                var span=selection.Clone();
                var outer=left?TextPatternRangeEndpoint.Start:TextPatternRangeEndpoint.End;
                var inner=left?TextPatternRangeEndpoint.End:TextPatternRangeEndpoint.Start;
                span.MoveEndpointByRange(inner,selection,outer);
                int moved=span.MoveEndpointByUnit(outer,TextUnit.Character,left?-max:max);
                if(moved==0 || Math.Abs(moved)>max)return "";
                string value=span.GetText(max+1);
                if(value==null || value.Length>max || value.Length==0 || Char.IsLowSurrogate(value[0]) ||
                    Char.IsHighSurrogate(value[value.Length-1]))return "";
                return value;
            } catch { return ""; }
        }
        static readonly char[] Breaks={'\r','\n','\v','\f','\a','\0','\uFFFC','\u2028','\u2029'};
        internal static string ContextSlice(string text,bool left) {
            var lines=text.Split(Breaks);
            var adjacent=left ? lines[lines.Length-1] : lines[0];
            if(adjacent.Length>ContextLimit) adjacent=left?adjacent.Substring(adjacent.Length-ContextLimit):adjacent.Substring(0,ContextLimit);
            if(adjacent.Length==0 || Sensitive(adjacent) || Char.IsLowSurrogate(adjacent[0]) || Char.IsHighSurrogate(adjacent[adjacent.Length-1]))return "";
            return adjacent.Trim();
        }
        internal static string SentenceAt(string left,string right,bool includeContext,out string before,out string after) {
            before=after="";
            int lastBreak=left.LastIndexOfAny(Breaks), nextBreak=right.IndexOfAny(Breaks);
            if(lastBreak>=0)left=left.Substring(lastBreak+1);
            if(nextBreak>=0)right=right.Substring(0,nextBreak);
            var text=left+right;
            int start=0,end=text.Length;
            foreach(Match m in Regex.Matches(text,@"[!?。！？]+|\.(?=\s|$)")) {
                if(m.Value=="." && Regex.IsMatch(text.Substring(0,m.Index),@"\b(?:[A-Z]|Fig|Figs|Eq|Eqs|Ref|Dr|Prof|Mr|Mrs|Ms|vs|et al|e\.g|i\.e)$"))continue;
                int stop=m.Index+m.Length;
                if(stop<left.Length && !String.IsNullOrWhiteSpace(text.Substring(stop))) {
                    start=stop;
                } else {
                    end=stop;
                    break;
                }
            }
            if(end<=start || (start==0 && left.Length>SentenceLimit) || (end==text.Length && right.Length>SentenceLimit))return "";
            var sentence=text.Substring(start,end-start).Trim();
            if(sentence.Length>SentenceLimit || Sensitive(sentence))return "";
            if(includeContext) {
                before=ContextSlice(text.Substring(0,start),true);
                after=ContextSlice(text.Substring(end),false);
            }
            return sentence;
        }
        internal static bool EnglishSentence(string text) {
            return text.Length>=8 && Regex.IsMatch(text,@"[a-zA-Z]{2,}.*\s+[a-zA-Z]") &&
                !Regex.IsMatch(text,@"[\u3400-\u9fff]|(?:https?|file)://|[\w.-]+@[\w.-]+|^[/\\]|^\w:\\",RegexOptions.IgnoreCase);
        }
        internal static Target ReadElement(AutomationElement el, bool live, bool context=false, bool sentence=false, SelectionMode selection=SelectionMode.Manual) {
            var info = el.Current;
            var handle = new IntPtr(info.NativeWindowHandle);
            if (!SafeElement(el)) return null;
            object obj;
            if (!el.TryGetCurrentPattern(TextPattern.Pattern, out obj)) return null;
            var ranges = ((TextPattern)obj).GetSelection();
            if (ranges == null || ranges.Length != 1) return null;
            var r = ranges[0];
            bool line = r.CompareEndpoints(TextPatternRangeEndpoint.Start, r, TextPatternRangeEndpoint.End) == 0;
            var readOnly = r.GetAttributeValue(TextPattern.IsReadOnlyAttribute);
            bool writable = Object.Equals(readOnly, false);
            string text="",before="",after="";
            if (line) {
                if (!live || !writable || (info.ControlType != ControlType.Edit && info.ControlType != ControlType.Document)) return null;
                if(sentence) {
                    string left=Nearby(r,true,SentenceLimit+1), right=Nearby(r,false,SentenceLimit+1);
                    if(left.Length>0 || right.Length>0) {
                        text=SentenceAt(left,right,context,out before,out after);
                        if(text.Length==0)return null;
                    }
                }
                if(text.Length==0) {
                    r.ExpandToEnclosingUnit(TextUnit.Line);
                    text=r.GetText(SentenceLimit+1);
                    sentence=false;
                }
            } else {
                if(selection==SelectionMode.Ignore)return null;
                text=r.GetText(4001);
                if(context && selection==SelectionMode.Manual && writable && !String.IsNullOrWhiteSpace(text) && text.Length<=4000 && !Sensitive(text)) {
                    before=ContextSlice(Nearby(r,true,ContextLimit),true);
                    after=ContextSlice(Nearby(r,false,ContextLimit),false);
                }
            }
            int limit = line ? SentenceLimit : 4000;
            if (String.IsNullOrWhiteSpace(text) || text.Length > limit || Sensitive(text)) return null;
            if (line && (text.Trim().Length < 5 || !Regex.IsMatch(text, "[a-zA-Z]"))) return null;
            return new Target { Edit = handle, element = el, range = r, Text = text, IsLine = line,
                Before=before,After=after,identity=el.GetRuntimeId(),IsSentence=line&&sentence,Writable = writable && !line };
        }

        // All fields used by the UI thread here are snapshots. UIA calls stay on a worker.
        internal bool SameSnapshot(Target other) {
            return other!=null && Text==other.Text && Before==other.Before && After==other.After &&
                Window==other.Window && Edit==other.Edit && Pid==other.Pid && IsLine==other.IsLine &&
                identity!=null && other.identity!=null && identity.SequenceEqual(other.identity);
        }

        internal bool Matches(Target fresh) {
            try {
                return fresh != null && Text == fresh.Text && Pid == fresh.Pid && Window == fresh.Window &&
                    Edit == fresh.Edit && IsLine == fresh.IsLine && Automation.Compare(element, fresh.element) &&
                    range.Compare(fresh.range);
            } catch { return false; }
        }

        internal bool StillSelected() {
            if (!Writable || Native.GetForegroundWindow() != Window || Native.Pid(Window) != Pid) return false;
            var fresh = Capture(Window, false);
            return Matches(fresh) && fresh.Writable;
        }
    }
}
