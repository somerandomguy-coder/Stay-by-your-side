// Stay by your side: the Windows helper.
// Tells the browser extension which apps can be looked at right now and which one is in focus. The
// browser starts it while your study room is asking, and it stops when the room stops asking. It has
// no network code: it only writes to the browser that started it.
//
// Built on your own PC by install.ps1, with the C# compiler that comes with Windows (so: C# 5).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class StayHelper {
  const double Enough = 0.15;     // a window counts when at least this much of it can be seen
  const int LookEveryMs = 700;

  struct Rect { public int Left, Top, Right, Bottom; public long Area { get { return (long)Math.Max(0, Right - Left) * Math.Max(0, Bottom - Top); } } }
  class Seen { public string Exe, Name, Title; public bool Focused; }

  static readonly HashSet<string> Browsers = new HashSet<string> { "chrome", "msedge", "brave", "vivaldi", "opera", "chromium", "arc", "thorium" };
  static readonly HashSet<string> Desktop = new HashSet<string> { "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd" };

  static void Main(string[] args) {
    try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); } catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
    if (args.Length > 0 && args[0] == "--once") { Console.OutputEncoding = Encoding.UTF8; Console.WriteLine(ToJson(Look())); return; }

    // The browser closes our input when it's done with us.
    var input = new Thread(delegate() {
      var s = Console.OpenStandardInput(); var b = new byte[256];
      try { while (s.Read(b, 0, b.Length) > 0) { } } catch (IOException) { }
      Environment.Exit(0);
    });
    input.IsBackground = true;
    input.Start();

    var output = Console.OpenStandardOutput();
    string last = null;
    while (true) {
      string now = ToJson(Look());
      if (now != last) {
        last = now;
        byte[] text = Encoding.UTF8.GetBytes(now);
        try { output.Write(BitConverter.GetBytes(text.Length), 0, 4); output.Write(text, 0, text.Length); output.Flush(); }
        catch (IOException) { return; }
      }
      Thread.Sleep(LookEveryMs);
    }
  }

  // ---------- what can be seen ----------

  static List<Seen> Look() {
    var free = new List<Rect>(); // the parts of the screens that nothing covers yet
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr m, IntPtr dc, ref Rect r, IntPtr l) { free.Add(r); return true; }, IntPtr.Zero);
    var seen = new List<Seen>();
    IntPtr front = GetForegroundWindow();

    EnumWindows(delegate(IntPtr w, IntPtr l) { // from the top one down
      if (!IsWindowVisible(w) || IsIconic(w)) return true;
      int hidden;
      // Another virtual desktop, or another workspace of a tiling window manager such as komorebi.
      if (DwmGetWindowAttribute(w, 14, out hidden, 4) == 0 && hidden != 0) return true;
      int style = GetWindowLong(w, -20);
      // Overlays, such as the border komorebi draws: as big as the screen, but you see through them.
      if (((style & 0x80) != 0 && (style & 0x40000) == 0) || (style & 0x20) != 0) return true;
      if (Desktop.Contains(ClassOf(w))) return true;
      Rect r;
      if (DwmGetWindowAttribute(w, 9, out r, 16) != 0 && !GetWindowRect(w, out r)) return true;
      if (r.Area <= 0) return true;

      long shown = 0;
      var rest = new List<Rect>();
      foreach (var f in free) { long left = Cut(f, r, rest); shown += f.Area - left; }
      if (Covers(w, style)) free = rest;

      string title = TitleOf(w);
      if (title.Length == 0) return true;
      if (w != front && shown < r.Area * Enough) return true;
      string path = PathOf(w), exe = Path.GetFileNameWithoutExtension(path).ToLowerInvariant();
      // Only a browser's title is passed on, and only to the extension, to tell its windows apart.
      seen.Add(new Seen { Exe = exe, Name = NameOf(path), Title = Browsers.Contains(exe) ? title : null, Focused = w == front });
      return true;
    }, IntPtr.Zero);
    return seen;
  }

  /// Adds what is left of `f` without `r` to `rest`, and returns its area.
  static long Cut(Rect f, Rect r, List<Rect> rest) {
    int l = Math.Max(f.Left, r.Left), t = Math.Max(f.Top, r.Top), e = Math.Min(f.Right, r.Right), b = Math.Min(f.Bottom, r.Bottom);
    if (l >= e || t >= b) { rest.Add(f); return f.Area; }
    long left = 0;
    foreach (var p in new[] {
      new Rect { Left = f.Left, Top = f.Top, Right = f.Right, Bottom = t }, new Rect { Left = f.Left, Top = b, Right = f.Right, Bottom = f.Bottom },
      new Rect { Left = f.Left, Top = t, Right = l, Bottom = b }, new Rect { Left = e, Top = t, Right = f.Right, Bottom = b } })
      if (p.Area > 0) { rest.Add(p); left += p.Area; }
    return left;
  }

  /// Whether you can't see what's behind it.
  static bool Covers(IntPtr w, int style) {
    if ((style & 0x80000) == 0) return true;
    uint key; byte alpha; uint flags;
    if (!GetLayeredWindowAttributes(w, out key, out alpha, out flags)) return false;
    return (flags & 1) == 0 && ((flags & 2) == 0 || alpha >= 128);
  }

  // ---------- names ----------

  static readonly Dictionary<string, string> names = new Dictionary<string, string>();
  static string NameOf(string path) {
    string name;
    if (names.TryGetValue(path, out name)) return name;
    try { name = FileVersionInfo.GetVersionInfo(path).FileDescription; } catch (Exception) { }
    if (String.IsNullOrWhiteSpace(name)) name = Path.GetFileNameWithoutExtension(path);
    return names[path] = name.Trim();
  }

  static string PathOf(IntPtr w) {
    uint id; GetWindowThreadProcessId(w, out id);
    string path = PathOf(id);
    if (!path.EndsWith("ApplicationFrameHost.exe", StringComparison.OrdinalIgnoreCase)) return path;
    // A Store app lives inside someone else's window.
    EnumChildWindows(w, delegate(IntPtr c, IntPtr l) {
      uint inner; GetWindowThreadProcessId(c, out inner);
      if (inner == id || ClassOf(c) != "Windows.UI.Core.CoreWindow") return true;
      path = PathOf(inner);
      return false;
    }, IntPtr.Zero);
    return path;
  }

  static string PathOf(uint process) {
    IntPtr h = OpenProcess(0x1000, false, process);
    if (h == IntPtr.Zero) return "app";
    try { var s = new StringBuilder(1024); int n = s.Capacity; return QueryFullProcessImageName(h, 0, s, ref n) ? s.ToString() : "app"; }
    finally { CloseHandle(h); }
  }

  static string ClassOf(IntPtr w) { var s = new StringBuilder(256); GetClassName(w, s, s.Capacity); return s.ToString(); }
  static string TitleOf(IntPtr w) { var s = new StringBuilder(1024); GetWindowText(w, s, s.Capacity); return s.ToString(); }

  // ---------- JSON ----------

  static string ToJson(List<Seen> seen) {
    var s = new StringBuilder("{\"windows\":[");
    for (int i = 0; i < seen.Count; i++) {
      if (i > 0) s.Append(',');
      s.Append("{\"name\":"); Quote(s, seen[i].Name);
      s.Append(",\"exe\":"); Quote(s, seen[i].Exe);
      if (seen[i].Title != null) { s.Append(",\"title\":"); Quote(s, seen[i].Title); }
      s.Append(",\"focused\":").Append(seen[i].Focused ? "true}" : "false}");
    }
    return s.Append("]}").ToString();
  }

  static void Quote(StringBuilder s, string v) {
    s.Append('"');
    foreach (char c in v) {
      if (c == '"' || c == '\\') s.Append('\\').Append(c);
      else if (c < ' ' || Char.IsSurrogate(c)) s.Append("\\u").Append(((int)c).ToString("x4"));
      else s.Append(c);
    }
    s.Append('"');
  }

  // ---------- Windows ----------

  delegate bool OnWindow(IntPtr w, IntPtr l);
  delegate bool OnMonitor(IntPtr m, IntPtr dc, ref Rect r, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(OnWindow f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr w, OnWindow f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, OnMonitor f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr w);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr w, out Rect r);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr w, int index);
  [DllImport("user32.dll")] static extern bool GetLayeredWindowAttributes(IntPtr w, out uint key, out byte alpha, out uint flags);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint process);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr w, int what, out int v, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr w, int what, out Rect v, int size);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, uint process);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder s, ref int n);
}
