// The window people see when they install Hearthost.
//
// It carries the ordinary installer (made by electron-builder) and runs it
// silently, so upgrades, shortcuts and uninstalling work as they always did;
// only the looks are ours. Written for the compiler and the .NET that every
// Windows 10 and 11 already has, so nothing extra has to be downloaded.
//
//   /S         everything silent, for scripts: handed on to the installer inside
//   --update   started by Hearthost itself: no questions, opens the app at the end
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Shapes;
using System.Windows.Threading;
using Microsoft.Win32;
using IOPath = System.IO.Path;

[assembly: AssemblyTitle("Hearthost Setup")]
[assembly: AssemblyProduct("Hearthost")]

static class Program {
  const string AppProcess = "Hearthost";
  static readonly Assembly Me = Assembly.GetExecutingAssembly();
  static readonly string Work = IOPath.Combine(IOPath.GetTempPath(), "hearthost-setup-" + Guid.NewGuid().ToString("N"));
  static readonly Dictionary<string, string> Words = new Dictionary<string, string>();
  static bool keepWork, busy, leaving, update;
  static string version, folder;
  static double shown;
  static Window win;

  static string UsualFolder { get { return IOPath.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Hearthost"); } }
  static string T(string key) { return Words.ContainsKey(key) ? Words[key].Replace("{version}", version) : key; }
  static X Get<X>(string name) where X : class { return (X)win.FindName(name); }
  static Stream Inside(string name) { return Me.GetManifestResourceStream(name); }
  static string TextInside(string name) { using (var r = new StreamReader(Inside(name))) return r.ReadToEnd(); }
  static bool Calm { get { return !SystemParameters.ClientAreaAnimation; } }

  [STAThread]
  static int Main(string[] args) {
    version = TextInside("version").Trim();
    update = args.Contains("--update");
    string lang = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName;
#if TEST
    lang = Environment.GetEnvironmentVariable("SETUP_LANG") ?? lang;
#endif
    // One line for each text: language, key, text. English fills what is missing.
    foreach (var wanted in new[] { "en", lang })
      foreach (var line in TextInside("strings").Split('\n')) { var p = line.Split('\t'); if (p.Length == 3 && p[0] == wanted) Words[p[1]] = p[2].Trim(); }
    try {
      if (args.Any(a => a.Equals("/S", StringComparison.OrdinalIgnoreCase))) {
        if (AppsOpen().Count > 0) return 2; // the installer inside would cut its worlds off
        return Run(Unpack(null), string.Join(" ", args.Where(a => !a.StartsWith("--")).Select(a => a.StartsWith("/D=") ? a : a.Contains(" ") ? "\"" + a + "\"" : a)), true).Result;
      }
      bool first; var only = new Mutex(true, "hearthost-setup-window", out first);
      if (!first) return 0;
      var app = new Application();
      Build();
      app.Run(win);
      GC.KeepAlive(only);
      return 0;
    } finally { if (!keepWork) try { Directory.Delete(Work, true); } catch { } }
  }

  // ------------------------------------------------------------ installing

  /** Takes the installer out of this file; says how far it is, 0 to 1. */
  static string Unpack(Action<double> far) {
    Directory.CreateDirectory(Work);
    string path = IOPath.Combine(Work, "installer.exe");
    using (var from = Inside("inner")) using (var to = File.Create(path)) {
      var part = new byte[1 << 20]; int n; long done = 0;
      while ((n = from.Read(part, 0, part.Length)) > 0) { to.Write(part, 0, n); done += n; if (far != null) far((double)done / from.Length); }
    }
    return path;
  }

  static Task<int> Run(string file, string arguments, bool silent) {
    return Task.Run(() => { using (var p = Process.Start(new ProcessStartInfo(file, arguments) { UseShellExecute = false, CreateNoWindow = silent })) { p.WaitForExit(); return p.ExitCode; } });
  }

  /** The folder it was installed to before, or null. */
  static string Installed() {
    try {
      using (var all = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall")) {
        if (all == null) return null;
        foreach (var id in all.GetSubKeyNames()) using (var one = all.OpenSubKey(id)) {
          var name = one.GetValue("DisplayName") as string; var how = one.GetValue("UninstallString") as string;
          if (name == null || how == null || !(name == "Hearthost" || name.StartsWith("Hearthost ") || name.StartsWith("Minecraft Dashboard"))) continue;
          var exe = how.TrimStart('"').Split('"')[0];
          var dir = IOPath.GetDirectoryName(exe.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? exe : exe.Substring(0, exe.IndexOf(".exe", StringComparison.OrdinalIgnoreCase) + 4));
          if (Directory.Exists(dir)) return dir;
        }
      }
    } catch { }
    return null;
  }

  /** Where the copies of the app that are open now were started from. */
  static List<string> AppsOpen() {
    var open = new List<string>(); int mine = Process.GetCurrentProcess().SessionId;
    foreach (var p in Process.GetProcessesByName(AppProcess)) using (p) {
      if (p.SessionId != mine) continue;
      string path = ""; try { path = p.MainModule.FileName; } catch { }
      open.Add(path);
    }
    return open;
  }

  static long SizeOf(string dir) {
    long sum = 0;
    try { foreach (var f in new DirectoryInfo(dir).EnumerateFiles("*", SearchOption.AllDirectories)) sum += f.Length; } catch { }
    return sum;
  }

  /** The installer inside says nothing about how far it is, so what it has unpacked is weighed. */
  static double Weigh(DateTime since, long whole) {
    double unpacked = 0;
    try {
      foreach (var d in new DirectoryInfo(IOPath.GetTempPath()).GetDirectories("ns*.tmp"))
        if (d.CreationTimeUtc >= since) unpacked = Math.Max(unpacked, SizeOf(IOPath.Combine(d.FullName, "7z-out")));
    } catch { }
    return Math.Min(1, unpacked / whole);
  }

  static async void Install() {
    if (busy) return;
    busy = true;
    try {
      string before = Installed();
      Show("Working"); Get<Button>("Shut").IsEnabled = false;
      Text("WorkTitle", T(before != null ? "inst_updating" : "inst_working")); Text("WorkText", T("inst_unpack"));
      Breathe(true);
      if (!await AppGone()) { busy = false; return; }

      string inner = await Task.Run(() => Unpack(f => win.Dispatcher.BeginInvoke((Action)(() => Progress(f * 0.08)))));
      long whole = long.Parse(TextInside("size"));
      var since = DateTime.UtcNow.AddSeconds(-1); var clock = Stopwatch.StartNew(); double unpackedAfter = 0;
      // What /D= says has to be the last, and stands without quotes even with spaces in it.
      var work = Run(inner, "/S" + (before != null ? " --updated" : "") + (folder != null ? " /D=" + folder : ""), true);
      while (await Task.WhenAny(work, Task.Delay(350)) != work) {
        if (unpackedAfter == 0) {
          double at = await Task.Run(() => Weigh(since, whole));
          Progress(0.08 + 0.52 * at);
          if (at > 0.98) { unpackedAfter = Math.Max(3, clock.Elapsed.TotalSeconds); Text("WorkText", T("inst_finish")); }
        } else {
          // Copying cannot be weighed, as old files are in the same place. It takes about
          // as long as unpacking did, so the bar moves by that and never says 100 itself.
          double t = clock.Elapsed.TotalSeconds - unpackedAfter;
          Progress(0.6 + 0.38 * (1 - Math.Exp(-t / unpackedAfter)));
        }
      }
      string where = Installed();
      if (work.Result != 0 || where == null || !File.Exists(IOPath.Combine(where, AppProcess + ".exe"))) throw new Exception("code " + work.Result);
      Progress(1);
      await Task.Delay(Calm ? 100 : 650);
      busy = false; Breathe(false); Celebrate();
      if (update) { Text("SaidTitle", T("inst_ready")); await Task.Delay(700); Open(where); return; }
      Say(T("inst_ready"), T("choose_sub"), T("open"), () => Open(where), null, null);
    } catch (Exception e) {
      busy = false; Breathe(false);
      Say(T("inst_failed"), T("inst_failed_text") + "\n" + e.Message, T("retry"), Install, T("inst_plain"), () => {
        keepWork = true;
        try { Process.Start(IOPath.Combine(Work, "installer.exe")); } catch { }
        Leave();
      });
    }
  }

  /** The installer inside would end the app by force, with its worlds open. So we wait until it is gone. */
  static async Task<bool> AppGone() {
    for (int i = 0; update && i < 90 && AppsOpen().Count > 0; i++) await Task.Delay(1000);
    var open = AppsOpen();
    if (open.Count == 0) return true;
    Breathe(false);
    bool stop = false;
    Say(T("inst_open"), T("inst_open_text"), T("inst_quit_it"), AskToQuit, T("cancel"), () => { stop = true; Leave(); });
    AskToQuit();
    while (!stop && AppsOpen().Count > 0) await Task.Delay(700);
    if (stop) return false;
    Show("Working"); Get<Button>("Shut").IsEnabled = false; Breathe(true);
    return true;
  }

  /** Newer versions quit on this word, after asking about running servers; older ones come to the front. */
  static void AskToQuit() {
    foreach (var path in AppsOpen().Where(p => p != "").Distinct()) try { Process.Start(new ProcessStartInfo(path, "--quit-for-update") { UseShellExecute = false }); } catch { }
  }

  static void Open(string where) {
#if TEST
    if (Environment.GetEnvironmentVariable("SETUP_STAY") != null) { Leave(); return; }
#endif
    try { Process.Start(new ProcessStartInfo(IOPath.Combine(where, AppProcess + ".exe")) { WorkingDirectory = where, UseShellExecute = true }); } catch { }
    Leave();
  }

  // ---------------------------------------------------------------- window

  static void Paint() {
    bool light = false;
    try { light = (int)Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 0) == 1; } catch { }
#if TEST
    light = Environment.GetEnvironmentVariable("SETUP_LIGHT") == "1";
#endif
    var colours = light
      ? new[] { "Ground", "#FFF9F8FB", "Text", "#FF1B1722", "Dim", "#FF5F5A6B", "Line", "#1F281946", "Soft", "#1A7C35F0", "Accent", "#FF7C35F0", "Ring", "#FFB18CFF" }
      : new[] { "Ground", "#FF17161B", "Text", "#FFF3F1F6", "Dim", "#FFABA7B5", "Line", "#24FFFFFF", "Soft", "#1FFFFFFF", "Accent", "#FF8A4BF5", "Ring", "#FFC9ADFF" };
    for (int i = 0; i < colours.Length; i += 2) { var b = new SolidColorBrush((Color)ColorConverter.ConvertFromString(colours[i + 1])); b.Freeze(); win.Resources[colours[i]] = b; }
  }

  static void Build() {
    using (var look = Inside("look")) win = (Window)XamlReader.Load(look);
    Paint();
    try {
      Directory.CreateDirectory(Work);
      foreach (var f in new[] { "regular", "semibold" }) using (var from = Inside("font-" + f)) using (var to = File.Create(IOPath.Combine(Work, f + ".ttf"))) from.CopyTo(to);
      win.FontFamily = new FontFamily(new Uri(Work.Replace('\\', '/') + "/"), "./#Onest, Segoe UI, Microsoft YaHei UI");
    } catch { win.FontFamily = new FontFamily("Segoe UI"); }
    folder = null;
    Text("Sub", T("choose_sub"));
    Get<Button>("Go").Content = T("inst_install"); Get<Button>("More").Content = T("advanced"); Get<Button>("Browse").Content = T("browse");
    string old = Installed();
    // Somebody who has it already keeps it where it is.
    if (old != null) { Get<Button>("Go").Content = T("inst_update"); Get<Button>("More").Visibility = Visibility.Collapsed; }
    Text("Folder", UsualFolder);

    Get<Button>("Go").Click += (s, e) => Install();
    Get<Button>("More").Click += (s, e) => { Get<Button>("More").Visibility = Visibility.Collapsed; var w = Get<StackPanel>("Where"); w.Visibility = Visibility.Visible; To(w, UIElement.OpacityProperty, 0, 1, 260, 0); };
    Get<Button>("Browse").Click += (s, e) => {
      using (var d = new System.Windows.Forms.FolderBrowserDialog { Description = T("inst_where") }) {
        if (d.ShowDialog() != System.Windows.Forms.DialogResult.OK) return;
        // Always a folder of its own: uninstalling removes the whole folder.
        folder = IOPath.GetFileName(d.SelectedPath).Equals("Hearthost", StringComparison.OrdinalIgnoreCase) ? d.SelectedPath : IOPath.Combine(d.SelectedPath, "Hearthost");
        Text("Folder", folder);
      }
    };
    Get<Button>("Small").Click += (s, e) => win.WindowState = WindowState.Minimized;
    Get<Button>("Shut").Click += (s, e) => Leave();
    win.MouseLeftButtonDown += (s, e) => { try { win.DragMove(); } catch { } };
    win.KeyDown += (s, e) => { if (e.Key == Key.Escape && !busy) Leave(); };
    win.Closing += (s, e) => { if (leaving) return; e.Cancel = true; if (Get<Button>("Shut").IsEnabled) Leave(); };
    win.Loaded += (s, e) => { Arrive(); if (update) Install(); else { Show("Welcome"); Get<Button>("Go").Focus(); }
#if TEST
      Test.Start(win);
#endif
    };
  }

  static void Text(string name, string text) { Get<TextBlock>(name).Text = text; }

  static void Say(string title, string text, string yes, Action onYes, string no, Action onNo) {
    Text("SaidTitle", title); Text("SaidText", text);
    Set("Do", yes, onYes); Set("Else", no, onNo);
    Get<Button>("Shut").IsEnabled = !busy; Show("Said"); Get<Button>("Do").Focus();
  }
  static readonly Dictionary<string, RoutedEventHandler> Handlers = new Dictionary<string, RoutedEventHandler>();
  static void Set(string name, string text, Action act) {
    var b = Get<Button>(name); b.Content = text; b.Visibility = text == null ? Visibility.Collapsed : Visibility.Visible;
    if (Handlers.ContainsKey(name)) b.Click -= Handlers[name];
    Handlers[name] = (s, e) => act(); b.Click += Handlers[name];
  }

  static void Progress(double at) {
    if (at <= shown && at > 0) return;
    shown = at; double width = Get<Border>("Track").Width;
    To(Get<Border>("Fill"), FrameworkElement.WidthProperty, null, Math.Max(12, width * at), 450, 0);
    Text("Percent", (int)Math.Round(at * 100) + "%");
  }

  // ------------------------------------------------------------- animations

  static void To(IAnimatable what, DependencyProperty which, double? from, double to, int ms, int wait, IEasingFunction ease = null) {
    if (Calm) { ms = 1; wait = 0; }
    var a = new DoubleAnimation(to, TimeSpan.FromMilliseconds(ms)) { From = from, BeginTime = TimeSpan.FromMilliseconds(wait), EasingFunction = ease ?? new CubicEase { EasingMode = EasingMode.EaseOut } };
    what.BeginAnimation(which, a);
  }

  static void Arrive() {
    To(Get<Grid>("Whole"), UIElement.OpacityProperty, 0, 1, 260, 0);
    var s = Get<ScaleTransform>("WholeScale"); var soft = new BackEase { Amplitude = 0.25, EasingMode = EasingMode.EaseOut };
    To(s, ScaleTransform.ScaleXProperty, 0.94, 1, 380, 0, soft); To(s, ScaleTransform.ScaleYProperty, 0.94, 1, 380, 0, soft);
    // The three faces of the cube fly together, the top one last.
    Face("FaceL", -14, 3, 220); Face("FaceR", 14, 3, 300); Face("FaceT", 0, -14, 420);
    if (!Calm) Get<TranslateTransform>("Float").BeginAnimation(TranslateTransform.YProperty, new DoubleAnimation(-4, 4, TimeSpan.FromSeconds(2.4)) { AutoReverse = true, RepeatBehavior = RepeatBehavior.Forever, EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut } });
  }
  static void Face(string name, double x, double y, int wait) {
    var p = Get<System.Windows.Shapes.Path>(name); var t = (TranslateTransform)p.RenderTransform; var e = new ExponentialEase { Exponent = 5, EasingMode = EasingMode.EaseOut };
    To(p, UIElement.OpacityProperty, 0, 1, 260, wait); To(t, TranslateTransform.XProperty, x, 0, 700, wait, e); To(t, TranslateTransform.YProperty, y, 0, 700, wait, e);
  }

  /** While it works the cube opens and closes. */
  static void Breathe(bool on) {
    var ways = new[] { Tuple.Create("FaceL", -2.2, 1.1), Tuple.Create("FaceR", 2.2, 1.1), Tuple.Create("FaceT", 0.0, -2.4) };
    foreach (var w in ways) {
      var t = (TranslateTransform)Get<System.Windows.Shapes.Path>(w.Item1).RenderTransform;
      foreach (var p in new[] { Tuple.Create(TranslateTransform.XProperty, w.Item2), Tuple.Create(TranslateTransform.YProperty, w.Item3) })
        if (on) t.BeginAnimation(p.Item1, new DoubleAnimation(0, p.Item2, TimeSpan.FromMilliseconds(Calm ? 1600 : 800)) { AutoReverse = true, RepeatBehavior = RepeatBehavior.Forever, BeginTime = TimeSpan.FromMilliseconds(Calm ? 0 : 500), EasingFunction = new CubicEase { EasingMode = EasingMode.EaseInOut } });
        else To(t, p.Item1, null, 0, 300, 0);
    }
  }

  static void Show(string page) {
    foreach (var name in new[] { "Welcome", "Working", "Said" }) {
      var g = Get<Grid>(name); var move = (TranslateTransform)g.RenderTransform;
      if (name == page) { g.Visibility = Visibility.Visible; g.IsHitTestVisible = true; To(g, UIElement.OpacityProperty, 0, 1, 320, 120); To(move, TranslateTransform.YProperty, 22, 0, 460, 120); }
      else if (g.Visibility == Visibility.Visible) { g.IsHitTestVisible = false; g.Visibility = Visibility.Collapsed; }
    }
  }

  static void Celebrate() {
    var back = new BackEase { Amplitude = 0.7, EasingMode = EasingMode.EaseOut }; var s = Get<ScaleTransform>("TickScale");
    To(Get<Grid>("Tick"), UIElement.OpacityProperty, 0, 1, 160, 0); To(s, ScaleTransform.ScaleXProperty, 0.3, 1, 420, 0, back); To(s, ScaleTransform.ScaleYProperty, 0.3, 1, 420, 0, back);
    if (Calm) return;
    var field = Get<Canvas>("Sparks"); var r = new Random(7); double cx = field.ActualWidth / 2, cy = 108;
    var colours = new[] { "#CBB0FF", "#A855F7", "#8A4BF5", "#47D18C" };
    for (int i = 0; i < 26; i++) {
      double angle = i * Math.PI * 2 / 26 + r.NextDouble() * 0.2, far = 120 + r.NextDouble() * 130, size = 6 + r.NextDouble() * 8;
      var bit = new Rectangle { Width = size, Height = size, RadiusX = 2, RadiusY = 2, Fill = (Brush)new BrushConverter().ConvertFromString(colours[i % 4]), RenderTransformOrigin = new Point(0.5, 0.5) };
      var turn = new RotateTransform(); var go = new TranslateTransform(); bit.RenderTransform = new TransformGroup { Children = { turn, go } };
      Canvas.SetLeft(bit, cx - size / 2); Canvas.SetTop(bit, cy - size / 2); field.Children.Add(bit);
      To(go, TranslateTransform.XProperty, 0, Math.Cos(angle) * far, 1100, 0); To(go, TranslateTransform.YProperty, 0, Math.Sin(angle) * far * 0.7 + 30, 1100, 0);
      To(turn, RotateTransform.AngleProperty, 0, 180 + r.Next(240), 1100, 0); To(bit, UIElement.OpacityProperty, 1, 0, 500, 600);
    }
  }

  /** The window folds away instead of vanishing. */
  static void Leave() {
    if (leaving) return;
    leaving = true;
    var into = new CubicEase { EasingMode = EasingMode.EaseIn }; var s = Get<ScaleTransform>("WholeScale");
    Face2("FaceL", -10, 4); Face2("FaceR", 10, 4); Face2("FaceT", 0, -10);
    To(s, ScaleTransform.ScaleXProperty, null, 0.92, 240, 90, into); To(s, ScaleTransform.ScaleYProperty, null, 0.92, 240, 90, into);
    To(Get<Grid>("Whole"), UIElement.OpacityProperty, null, 0, 240, 90, into);
    var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(Calm ? 30 : 360) }; t.Tick += (a, b) => { t.Stop(); win.Close(); }; t.Start();
  }
  static void Face2(string name, double x, double y) {
    var t = (TranslateTransform)Get<System.Windows.Shapes.Path>(name).RenderTransform; var e = new CubicEase { EasingMode = EasingMode.EaseIn };
    To(t, TranslateTransform.XProperty, null, x, 300, 0, e); To(t, TranslateTransform.YProperty, null, y, 300, 0, e);
  }
}
