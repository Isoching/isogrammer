using System;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media.Imaging;
using System.Windows.Markup;
using System.Windows.Interop;
using System.Windows.Threading;
using System.Reflection;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using Forms = System.Windows.Forms;

namespace Isogrammer {
    internal partial class Panel : Window {
        const string Ink = "#222039", Muted = "#625F77", Purple = "#5434AA", Wash = "#F1EDFB";
        static Brush Paint(string hex) { return (Brush)new BrushConverter().ConvertFromString(hex); }
        static TextBlock Label(string text, double size, string color, bool bold) {
            return new TextBlock { Text = text, FontSize = size, Foreground = Paint(color),
                FontWeight = bold ? FontWeights.SemiBold : FontWeights.Normal, VerticalAlignment = VerticalAlignment.Center,
                TextWrapping = TextWrapping.Wrap };
        }
        static Button Btn(string text, bool primary, Action click) {
            var b = new Button { Content = text, Height = 32, Padding = new Thickness(10,0,10,0), FontSize = 13,
                FontWeight = FontWeights.SemiBold, Focusable = true, Cursor = Cursors.Hand,
                Background = Paint(primary ? Purple : Wash), Foreground = Paint(primary ? "#FFFFFF" : Purple) };
            b.Click += delegate { click(); };
            return b;
        }
        static Grid Row(params FrameworkElement[] children) {
            var grid = new Grid();
            for (int i=0; i<children.Length; i++) {
                grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                var child = children[i];
                child.Margin = new Thickness(i == 0 ? 0 : 3,0,i == children.Length-1 ? 0 : 3,0);
                Grid.SetColumn(child, i);
                grid.Children.Add(child);
            }
            return grid;
        }
        static void Add(StackPanel box, FrameworkElement child, int gap) {
            child.Margin = new Thickness(0,gap,0,0);
            box.Children.Add(child);
        }
        static ComboBox Picker(params string[] variants) {
            return new ComboBox { ItemsSource = variants, SelectedIndex = 0, Height=32, FontSize=13,
                Padding = new Thickness(7,4,4,3), Foreground=Paint(Ink), VerticalContentAlignment=VerticalAlignment.Center };
        }
        static TextBox Editor(bool readOnly) {
            return new TextBox { Height=88, FontSize=15, Padding=new Thickness(9,7,9,7), Foreground=Paint(Ink),
                TextWrapping=TextWrapping.Wrap, VerticalScrollBarVisibility=ScrollBarVisibility.Auto, AcceptsReturn=true,
                Background=Paint(readOnly ? "#F6F4FC" : "#FCFCFF"), BorderBrush=Paint("#DBD6EB"),
                IsReadOnly=readOnly, MaxLength=4000, IsUndoEnabled=false, SelectionBrush=Paint("#B9A4FA") };
        }
        readonly StackPanel editor = new StackPanel(), settings = new StackPanel();
        readonly TextBox input = Editor(false), output = Editor(true);
        readonly ComboBox scene = Picker("日常写作","商务邮件","工作沟通","日常聊天","幻灯片","学术论文");
        readonly ComboBox style = Picker("自然","精简","礼貌");
        readonly ComboBox versions = Picker();
        readonly TextBlock source = Label("选中文字后按快捷键，或粘贴到这里",12,Muted,false);
        readonly TextBlock state = Label("仅在本机处理",12,Muted,false);
        readonly TextBlock help = Label("",11,Muted,false), build = Label("",11,Muted,false);
        readonly TextBlock notice = Label("",12,Purple,true);
        readonly Button copy, replace, dismiss, gear;
        readonly ProgressBar progress = new ProgressBar { Height=2, IsIndeterminate=true, Visibility=Visibility.Hidden, Foreground=Paint(Purple) };
        readonly Options options;
        readonly bool testing;
        readonly Image logo;
        readonly string[] tools = {"translate","polish","check","suggest","draft","rewrite"};

        internal Panel(Options config, bool test) {
            options = config;
            testing = test;
            Title = "Isogrammer Desktop";
            Width=412; SizeToContent=SizeToContent.Height;
            WindowStyle = WindowStyle.None;
            ResizeMode = ResizeMode.NoResize;
            AllowsTransparency=true; Background=Brushes.Transparent;
            Topmost=true; ShowInTaskbar=false; ShowActivated=false;
            FontFamily=new FontFamily("Segoe UI, Microsoft YaHei UI"); FontSize=13;
            UseLayoutRounding=true;
            Resources.Add(typeof(Button), (Style)XamlReader.Parse(
                @"<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' TargetType='Button'>
                  <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='Button'>
                  <Border x:Name='box' xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' CornerRadius='7'
                    Background='{TemplateBinding Background}' Padding='{TemplateBinding Padding}'>
                    <ContentPresenter VerticalAlignment='Center' HorizontalAlignment='Center'/></Border>
                  <ControlTemplate.Triggers>
                  <Trigger Property='IsMouseOver' Value='True'><Setter TargetName='box' Property='Opacity' Value='0.78'/></Trigger>
                  <Trigger Property='IsPressed' Value='True'><Setter TargetName='box' Property='Opacity' Value='0.6'/></Trigger>
                  <Trigger Property='IsEnabled' Value='False'><Setter TargetName='box' Property='Opacity' Value='0.48'/></Trigger>
                  </ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter></Style>"));
            var body = new StackPanel();
            var head = new DockPanel { LastChildFill=true };
            logo = new Image { Width=30, Height=30, Margin=new Thickness(0,0,9,0) };
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("logo.png")) {
                var bitmap = new BitmapImage();
                bitmap.BeginInit(); bitmap.CacheOption=BitmapCacheOption.OnLoad; bitmap.StreamSource=stream; bitmap.EndInit();
                logo.Source=bitmap; Icon=bitmap;
            }
            head.Children.Add(logo);
            var close = Btn("×",false,HidePanel);
            close.Width=32; close.FontSize=18; close.ToolTip="收起到托盘 · Esc"; close.Margin=new Thickness(6,0,0,0);
            DockPanel.SetDock(close,Dock.Right); head.Children.Add(close);
            gear = Btn("设置",false,ToggleSettings);
            DockPanel.SetDock(gear,Dock.Right); head.Children.Add(gear);
            var pdf = Btn("PDF",false,OpenPdf);
            pdf.Margin=new Thickness(0,0,6,0);
            pdf.ToolTip="打开本机 PDF 划词翻译，可框选扫描件";
            DockPanel.SetDock(pdf,Dock.Right); head.Children.Add(pdf);
            if(Portable.Bundled) {
                var library = Btn("词库",false,OpenLibrary);
                library.Margin=new Thickness(0,0,6,0);
                library.ToolTip="在本机匹配原文里的化工术语与句式";
                DockPanel.SetDock(library,Dock.Right); head.Children.Add(library);
            }
            var brand = new StackPanel();
            brand.Children.Add(Label("Isogrammer",18,Ink,true));
            brand.Children.Add(Label("DESKTOP     /     本机助手",10,Purple,true));
            brand.Cursor=Cursors.SizeAll;
            brand.MouseLeftButtonDown += delegate { if (Mouse.LeftButton == MouseButtonState.Pressed) DragMove(); };
            head.Children.Add(brand);
            Add(body,head,0);
            Add(body,notice,6);
            Add(body,editor,0);
            Add(editor,Row(scene,style),6);
            Add(editor,source,12);
            Add(editor,input,6);
            var labels = new[] { "翻译", "润色", "纠错", "续写", "起草", "改写" };
            Add(editor,Row(tools.Select((t,i) => Btn(labels[i], t=="polish", () => StartAction(t,false))).ToArray()),10);
            Add(editor,progress,7);
            Add(editor,versions,4);
            versions.ToolTip="比较改写版本。切换版本不会更改原文。";
            versions.SelectionChanged += delegate { SelectVersion(); };
            Add(editor,state,4);
            Add(editor,output,6);
            copy = Btn("复制结果",false,() => CopyResult());
            replace = Btn("替换选区",true,() => Replace());
            dismiss = Btn("清空",false,Clear);
            Add(editor, Row(dismiss,copy,replace),11);
            Add(editor,help,12);
            settings.Visibility=Visibility.Collapsed;
            Add(body, settings,0);
            BuildSettings();
            var frame = new Border { CornerRadius=new CornerRadius(16), Background=Brushes.White,
                BorderThickness=new Thickness(1), BorderBrush=Paint("#D1C9E6"), Padding=new Thickness(18,15,18,14),
                Child=new ScrollViewer { Content=body, VerticalScrollBarVisibility=ScrollBarVisibility.Auto, HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled } };
            Content=frame;
            scene.SelectionChanged += delegate {
                if (scene.SelectedIndex >= 0) style.SelectedIndex=options.Preferred(scene.SelectedIndex);
                Edited();
            };
            style.SelectionChanged += delegate { Edited(); };
            input.TextChanged += delegate { Edited(); };
            PreviewKeyDown += delegate(object sender, KeyEventArgs e) {
                if (e.Key==Key.Escape) { HidePanel(); e.Handled=true; }
                else if (e.Key==Key.Enter && Keyboard.Modifiers==ModifierKeys.Control && editor.IsVisible) {
                    StartAction("translate",false); e.Handled=true;
                }
            };
            Closing += delegate(object sender, System.ComponentModel.CancelEventArgs e) {
                if (!quitting) { e.Cancel=true; HidePanel(); }
            };
            HelpText();
            ResetResult();
        }

        void Position() {
            var mouse = Forms.Cursor.Position;
            var screen = Forms.Screen.FromPoint(mouse).WorkingArea;
            var transform = HwndSource.FromHwnd(hwnd).CompositionTarget.TransformFromDevice;
            var min = transform.Transform(new Point(screen.Left, screen.Top));
            var max = transform.Transform(new Point(screen.Right,screen.Bottom));
            var point = transform.Transform(new Point(mouse.X,mouse.Y));
            Width = Math.Min(412,max.X-min.X-16);
            MaxHeight=max.Y-min.Y-16;
            UpdateLayout();
            Left=Math.Max(min.X+8,Math.Min(max.X-Width-8,point.X+18));
            Top=Math.Max(min.Y+8,Math.Min(max.Y-ActualHeight-8,point.Y+18));
        }
        void HelpText() {
            help.Text = options.Modifier + " + Q 翻译   W 润色   R 改写   E 纠错   A 写作    Esc 收起";
        }
        void Reveal(bool focus) {
            if (!IsVisible) { Position(); Show(); Position(); }
            if (focus) { Activate(); input.Focus(); input.CaretIndex=input.Text.Length; }
        }

        readonly ComboBox modifier = Picker("Alt","Ctrl + Alt","Ctrl + Shift");
        readonly CheckBox learn = new CheckBox { Content="根据已采用的润色风格排序（仅保存次数）" };
        readonly CheckBox british = new CheckBox { Content="使用英式英语" };
        readonly CheckBox context = new CheckBox { Content="润色和改写时附带同段前后文（前后各至多 160 字）" };
        readonly CheckBox panelPolish = new CheckBox { Content="在本助手输入框内自动调用本机模型润色英文" };
        readonly TextBox extraApps = new TextBox { Height=27, VerticalContentAlignment=VerticalAlignment.Center, MaxLength=450 };
        readonly ComboBox extraPolicy = PolicyPicker(false);
        readonly List<ComboBox> policy = new List<ComboBox>();
        static readonly string[][] groups = {
            new[]{"outlook","olk","hxoutlook"}, new[]{"teams","ms-teams"}, new[]{"wechat","weixin","wechatappex"},
            new[]{"powerpnt","wpp"}, new[]{"winword","wps"}, new[]{"notepad","wordpad"}, new[]{"msedge","chrome","firefox"},
            new[]{"onenote","onenoteim"}, new[]{"excel","et"}, Target.PdfReaders
        };
        readonly string[] groupNames = { "Outlook", "Teams", "微信", "PowerPoint / WPS 演示", "Word / WPS 文字", "记事本 / 写字板",
            "Edge / Chrome / Firefox", "OneNote", "Excel / WPS 表格", "PDF 阅读器" };
        static ComboBox PolicyPicker(bool pdf) {
            var choice=pdf ? Picker("仅快捷键","自动划词","停用") :
                Picker("仅快捷键","自动划词","划词和实时纠错","实时润色","划词和实时润色","停用");
            choice.Height=27;
            return choice;
        }
        internal static bool TryExtraApps(string names,out string[] apps) {
            apps=names.ToLowerInvariant().Split(new[]{' ', ',', '，', ';', '；', '\t'},StringSplitOptions.RemoveEmptyEntries)
                .Select(n=>n.EndsWith(".exe",StringComparison.Ordinal)?n.Substring(0,n.Length-4):n).Distinct().ToArray();
            return apps.Length<=8 && apps.All(n=>Regex.IsMatch(n,@"^[\p{L}\p{Nd}][\p{L}\p{Nd}._-]{0,49}$") &&
                Target.AllowedProcess(n) && !groups.Any(g=>g.Contains(n)));
        }
        void BuildSettings() {
            Add(settings,Label("快捷键组合",12,Ink,true),7);
            Add(settings,modifier,4);
            Add(settings,Label("应用权限",13,Ink,true),11);
            Add(settings,Label("划词读取前台选区。实时纠错读取光标行，实时润色在停顿后检查光标句。仅在支持的编辑框可用，均在本机处理。",11,Muted,false),4);
            for (int i=0;i<groups.Length;i++) {
                var choice=PolicyPicker(groups[i]==Target.PdfReaders);
                policy.Add(choice);
                Add(settings,Row(Label(groupNames[i],12,Ink,false),choice),4);
            }
            Add(settings,Label("其他应用进程名，共用右侧权限（如 slack.exe, notion）",11,Muted,false),8);
            Add(settings,Row(extraApps,extraPolicy),4);
            Add(settings,context,10);
            Add(settings,panelPolish,8);
            Add(settings,british,10);
            Add(settings,learn,8);
            Add(settings,Row(Btn("重置偏好计数",false,() => { options.Choices.Clear(); notice.Text=options.Save()?"已清除计数":"计数仅在本次会话中清除"; }),
                Btn("保存设置",true,SaveOptions)),10);
            if(Portable.Bundled) Add(settings,Row(Btn("模型与 Word 设置",false,()=>OpenDesk("/#setup")),Btn("全文润色",false,()=>OpenDesk("/#document"))),8);
            Add(settings,build,10);
            Add(settings,Row(Btn("检查更新",false,() => CheckUpdate(true)), Btn("退出助手",false,Quit)),7);
        }
        void ToggleSettings() {
            bool open = settings.Visibility != Visibility.Visible;
            editor.Visibility=open ? Visibility.Collapsed : Visibility.Visible;
            settings.Visibility=open ? Visibility.Visible : Visibility.Collapsed;
            gear.Content=open ? "返回" : "设置";
            if (open) {
                modifier.SelectedIndex=Math.Max(0,Array.IndexOf((string[])modifier.ItemsSource,options.Modifier));
                learn.IsChecked=options.Learn;
                british.IsChecked=options.British;
                context.IsChecked=options.Context;
                panelPolish.IsChecked=options.PanelPolish;
                extraApps.Text=String.Join(", ",options.ExtraApps);
                int extra=options.ExtraApps.Count==0?0:options.Policy(options.ExtraApps[0]);
                extraPolicy.SelectedIndex=extra<0?extraPolicy.Items.Count-1:extra;
                for (int i=0;i<groups.Length;i++) {
                    int level=options.Policy(groups[i][0]);
                    policy[i].SelectedIndex=level<0?policy[i].Items.Count-1:level<policy[i].Items.Count-1?level:0;
                }
                CheckUpdate(true);
            }
            if (IsVisible) { UpdateLayout(); Position(); }
        }
        void SaveOptions() {
            string[] names;
            if(!TryExtraApps(extraApps.Text,out names)) {
                notice.Text="请填至多 8 个进程名。不能包含路径、已列出的应用或受保护程序。";
                extraApps.Focus();return;
            }
            options.Modifier=(string)modifier.SelectedItem;
            options.British=british.IsChecked == true;
            options.Learn=learn.IsChecked == true;
            options.Context=context.IsChecked==true;
            options.PanelPolish=panelPolish.IsChecked==true;
            options.Auto.Clear(); options.Live.Clear(); options.Polish.Clear(); options.Block.Clear();
            for (int i=0;i<groups.Length;i++) {
                int level=policy[i].SelectedIndex;
                options.ApplyPolicy(groups[i],level==policy[i].Items.Count-1?-1:level);
            }
            options.ExtraApps=names.ToList();
            options.ApplyPolicy(names,extraPolicy.SelectedIndex==extraPolicy.Items.Count-1?-1:extraPolicy.SelectedIndex);
            notice.Text=options.Save()?"设置已保存":"设置仅在本次会话生效";
            captureEpoch++; pending=last=null; stable.Reset();
            Cancel();
            if (target!=null && (options.Block.Contains(target.AppName)||(!options.Context&&target.HasContext))) Clear();
            Register(); HelpText(); ToggleSettings();
        }
    }
}
