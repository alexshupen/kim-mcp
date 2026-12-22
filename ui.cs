// Compiled on the fly by ui.ps1 (C# 5, .NET Framework). See ui.ps1 for what it does and what it refuses.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using KimUia;

public class KimUiError : Exception { public KimUiError(string m) : base(m) { } }

public static class KimUi
{
    // ---------- Win32 ----------
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
    [DllImport("user32.dll")] static extern bool RedrawWindow(IntPtr h, IntPtr r, IntPtr rgn, uint flags);
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref POINT p);
    [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);

    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public int pad; public int dx, dy; public uint data, flags, time; public IntPtr extra; }
    [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] i, int size);

    // A dialog can also come to the front after the call that opened it has returned. The next call notices it:
    // the keyboard is in a Workbench window that did not exist at the end of the last call.
    static IntPtr userWindow; static HashSet<long> knownWindows; static uint knownPid; static DateTime knownAt;

    static void GiveBack(IntPtr to)
    {
        for (int i = 0; i < 10 && GetForegroundWindow() != to; i++)
        {
            // Windows lets a program pass the keyboard on only right after it made input itself. This is a mouse
            // event with no movement and no button: nothing on screen reacts to it.
            if (i > 0) SendInput(1, new INPUT[1], Marshal.SizeOf(typeof(INPUT)));
            SetForegroundWindow(to); Thread.Sleep(60);
        }
    }

    // Real pixels on every monitor, like Qt itself: otherwise clicks land beside the target on scaled screens.
    static void DpiAware() { try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { } }

    class Win { public IntPtr H, Owner; public string Title, Cls; public bool Enabled, Min, Hung; public RECT R; }

    static uint pid;

    static List<Win> Windows()
    {
        var res = new List<Win>(); // EnumWindows goes from the top of the z order down
        EnumWindows((h, l) =>
        {
            uint p; GetWindowThreadProcessId(h, out p);
            if (p != pid || !IsWindowVisible(h)) return true;
            var c = new StringBuilder(128); GetClassName(h, c, 128);
            var t = new StringBuilder(512); GetWindowText(h, t, 512);
            RECT r; GetWindowRect(h, out r);
            res.Add(new Win { H = h, Owner = GetWindow(h, 4), Title = t.ToString(), Cls = c.ToString(), Enabled = IsWindowEnabled(h), Min = IsIconic(h), Hung = IsHungAppWindow(h), R = r });
            return true;
        }, IntPtr.Zero);
        return res;
    }

    static Dictionary<string, object> Describe(Win w)
    {
        var d = new Dictionary<string, object> { { "hwnd", w.H.ToInt64() }, { "title", w.Title }, { "enabled", w.Enabled }, { "size", (w.R.R - w.R.L) + "x" + (w.R.B - w.R.T) }, { "pos", w.R.L + "," + w.R.T } };
        if (w.Min) d["minimized"] = true;
        if (w.Hung) d["notResponding"] = true;
        if (IsPopup(w)) d["popup"] = true;
        return d;
    }

    static bool IsPopup(Win w) { return w.Cls.StartsWith("Qt") && (w.Cls.Contains("Popup") || w.Cls.Contains("DropShadow")); }

    // ---------- request helpers ----------
    static Dictionary<string, object> q;
    static string S(string k) { object v; return q.TryGetValue(k, out v) && v != null ? Convert.ToString(v, System.Globalization.CultureInfo.InvariantCulture) : ""; }
    static bool B(string k) { object v; return q.TryGetValue(k, out v) && v is bool && (bool)v; }
    static int I(string k, int def) { object v; if (!q.TryGetValue(k, out v) || v == null) return def; return Convert.ToInt32(v); }

    static string Clean(string s) { return Regex.Replace((s ?? "").Replace("&&", "\u0001").Replace("&", "").Replace("\u0001", "&"), "\\s+", " ").Trim(); }

    // ---------- UI Automation ----------
    static IUIAutomation2 uia;
    static IUIAutomationCacheRequest cache;
    static IUIAutomationCondition any;
    const int pType = 30003, pName = 30005, pEnabled = 30010, pId = 30011, pHelp = 30013, pOffscreen = 30022, pValue = 30045, pReadOnly = 30046, pSelected = 30079, pToggle = 30086;
    static readonly int[] PatternFlags = { 30031, 30041, 30036, 30028, 30043 }; // Is...PatternAvailable: invoke, toggle, selection item, expand/collapse, value
    static readonly string[] Types = { "Button", "Calendar", "CheckBox", "ComboBox", "Edit", "Hyperlink", "Image", "ListItem", "List", "Menu", "MenuBar", "MenuItem", "ProgressBar", "RadioButton", "ScrollBar", "Slider", "Spinner", "StatusBar", "Tab", "TabItem", "Text", "ToolBar", "ToolTip", "Tree", "TreeItem", "Custom", "Group", "Thumb", "DataGrid", "DataItem", "Document", "SplitButton", "Window", "Pane", "Header", "HeaderItem", "Table", "TitleBar", "Separator" };

    static void InitCache()
    {
        uia = (IUIAutomation2)new CUIAutomation8();
        uia.AutoSetFocus = 0; // otherwise every pattern call brings Workbench to the front
        uia.TransactionTimeout = 8000; uia.ConnectionTimeout = 5000;
        any = uia.CreateTrueCondition();
        cache = uia.CreateCacheRequest();
        cache.TreeScope = TreeScope.TreeScope_Element; cache.TreeFilter = uia.RawViewCondition;
        foreach (var p in new[] { pType, pName, pEnabled, pId, pHelp, pOffscreen, pValue, pReadOnly, pSelected, pToggle }) cache.AddProperty(p);
        foreach (var p in PatternFlags) cache.AddProperty(p);
        cache.AddProperty(30001); // rectangle
    }

    class Node { public IUIAutomationElement E; public string Name, Type, Id; public int Depth; public Node Parent; }

    static string TypeName(IUIAutomationElement e) { int t = 0; try { t = e.CachedControlType - 50000; } catch { } return t >= 0 && t < Types.Length ? Types[t] : "?"; }

    // Long containers (the hierarchy lists every entity of the map) are not opened unless asked for.
    static bool Heavy(string type) { return type == "Tree" || type == "DataGrid" || type == "Table" || type == "List" || type == "TreeItem" || type == "DataItem"; }

    static List<IUIAutomationElement> Kids(IUIAutomationElement e)
    {
        var r = new List<IUIAutomationElement>();
        try { var a = e.FindAllBuildCache(TreeScope.TreeScope_Children, any, cache); if (a != null) for (int i = 0, n = a.Length; i < n; i++) r.Add(a.GetElement(i)); }
        catch (COMException) { } // gone while we were looking
        return r;
    }

    static int visited;

    static IEnumerable<Node> Walk(Node root, bool deep, int maxDepth, int limit)
    {
        var st = new Stack<Node>(); st.Push(root);
        while (st.Count > 0)
        {
            var n = st.Pop();
            if (n != root) { visited++; yield return n; }
            if (visited >= limit || n.Depth >= maxDepth) continue;
            if (n != root && !deep && Heavy(n.Type)) continue;
            var kids = Kids(n.E);
            for (int i = kids.Count - 1; i >= 0; i--)
            {
                var k = kids[i];
                string nm = ""; string id = "";
                try { nm = Clean(k.CachedName); id = k.CachedAutomationId; } catch { }
                st.Push(new Node { E = k, Name = nm, Id = id, Type = TypeName(k), Depth = n.Depth + 1, Parent = n });
            }
        }
    }

    static Node Root(Win w)
    {
        return new Node { E = uia.ElementFromHandleBuildCache(w.H, cache), Name = Clean(w.Title), Type = "Window", Depth = 0 };
    }

    static object Cached(IUIAutomationElement e, int p)
    {
        try { var v = e.GetCachedPropertyValueEx(p, 1); return v != null && v.GetType().IsCOMObject ? null : v; } catch { return null; }
    }

    static bool Hidden(Node n) { try { return n.E.CachedIsOffscreen != 0; } catch { return false; } }

    static Dictionary<string, object> Describe(Node n)
    {
        var d = new Dictionary<string, object> { { "name", n.Name }, { "type", n.Type } };
        var e = n.E;
        try
        {
            var r = e.CachedBoundingRectangle;
            d["rect"] = r.left + "," + r.top + " " + (r.right - r.left) + "x" + (r.bottom - r.top);
            if (e.CachedIsEnabled == 0) d["disabled"] = true;
            if (e.CachedIsOffscreen != 0) d["hidden"] = true;
            if (!string.IsNullOrEmpty(e.CachedHelpText) && Clean(e.CachedHelpText) != n.Name) d["help"] = Clean(e.CachedHelpText);
        }
        catch { }
        var t = Cached(e, pToggle); if (t is int) d["checked"] = (int)t == 1;
        var s = Cached(e, pSelected); if (s is bool && (bool)s) d["selected"] = true;
        var v = Cached(e, pValue); if (v != null && v.ToString() != "" && v.ToString() != n.Name) d["value"] = v;
        var ro = Cached(e, pReadOnly); if (ro is bool && (bool)ro && n.Type == "Edit") d["readOnly"] = true;
        var ps = new List<string>(); string[] names = { "invoke", "toggle", "select", "expand", "value" };
        for (int i = 0; i < PatternFlags.Length; i++) { var f = Cached(e, PatternFlags[i]); if (f is bool && (bool)f) ps.Add(names[i]); }
        if (ps.Count > 0) d["can"] = string.Join(",", ps);
        return d;
    }

    // ---------- choosing a window and an element ----------
    static readonly Regex Protected = new Regex("script authorization|virtual machine exception", RegexOptions.IgnoreCase);

    static Win PickWindow()
    {
        var all = Windows().Where(w => w.Cls.StartsWith("Qt") || w.Cls == "#32770").ToList();
        if (all.Count == 0) throw new KimUiError("no visible Workbench window");
        string sel = S("window");
        if (sel == "")
        {
            // An open popup menu first, then the topmost enabled titled window (a modal dialog disables the others).
            var w = all.FirstOrDefault(x => IsPopup(x) && x.Enabled) ?? all.FirstOrDefault(x => x.Enabled && x.Title != "" && x.Owner != IntPtr.Zero && !x.Min) ?? all.FirstOrDefault(x => x.Enabled && x.Title.IndexOf("World Editor", StringComparison.OrdinalIgnoreCase) >= 0) ?? all.FirstOrDefault(x => x.Enabled && x.Title != "");
            if (w == null) throw new KimUiError("no usable window; name one with window");
            return w;
        }
        long h;
        if (long.TryParse(sel, out h))
        {
            var w = all.FirstOrDefault(x => x.H.ToInt64() == h);
            if (w == null) throw new KimUiError("window " + sel + " does not belong to this Workbench");
            return w;
        }
        if (sel == "popup")
        {
            var w = all.FirstOrDefault(IsPopup);
            if (w == null) throw new KimUiError("no popup menu is open");
            return w;
        }
        var hits = all.Where(x => Clean(x.Title).TrimStart('*').Equals(sel, StringComparison.OrdinalIgnoreCase)).ToList();
        if (hits.Count == 0) hits = all.Where(x => x.Title.IndexOf(sel, StringComparison.OrdinalIgnoreCase) >= 0).ToList();
        if (hits.Count == 0) throw new KimUiError("no window titled '" + sel + "'. Open: " + string.Join(" | ", all.Select(x => x.Title == "" ? "(popup)" : x.Title)));
        return hits[0];
    }

    static void GuardWindow(Win w)
    {
        if (Protected.IsMatch(w.Title)) throw new KimUiError("refused: '" + w.Title + "' is answered by the user (or by auth-allow.txt), never by kim_ui");
        // The same request without its usual title, or a dialog opened over it.
        if (w.Owner != IntPtr.Zero || w.Cls == "#32770")
            foreach (var n in Walk(Root(w), false, 6, visited + 80))
                if (Regex.IsMatch(n.Name, "script '[^']+'.*method '[^']+'", RegexOptions.IgnoreCase | RegexOptions.Singleline)) throw new KimUiError("refused: this dialog asks for a script permission; the user decides");
    }

    static List<Node> Find(Win w)
    {
        bool deep = B("deep"), contains = B("contains");
        int limit = I("limit", 6000), depth = I("depth", 40);
        visited = 0;
        Node root = Root(w);
        string within = Clean(S("within"));
        if (within != "")
        {
            var c = Walk(root, false, depth, limit).Where(n => n.Name.Equals(within, StringComparison.OrdinalIgnoreCase) && Kids(n.E).Count > 0).ToList();
            var vis = c.Where(n => !Hidden(n)).ToList();
            var pick = vis.Count > 0 ? vis : c;
            if (pick.Count == 0) throw new KimUiError("no container named '" + within + "' in '" + w.Title + "'");
            root = pick.FirstOrDefault(n => n.Type == "Pane" || n.Type == "Group" || n.Type == "Window") ?? pick[0]; root.Depth = 0; visited = 0; // a tab bar carries the name of its open tab
        }
        string name = Clean(S("name")), type = S("type"), id = S("id");
        var hits = new List<Node>();
        foreach (var n in Walk(root, deep, depth, limit))
        {
            if (type != "" && !n.Type.Equals(type, StringComparison.OrdinalIgnoreCase)) continue;
            if (id != "" && !(n.Id ?? "").EndsWith(id, StringComparison.OrdinalIgnoreCase)) continue;
            if (name != "" && !(contains ? n.Name.IndexOf(name, StringComparison.OrdinalIgnoreCase) >= 0 : n.Name.Equals(name, StringComparison.OrdinalIgnoreCase))) continue;
            hits.Add(n);
        }
        return hits;
    }

    static Node FindOne(Win w)
    {
        if (S("name") == "" && S("id") == "" && S("type") == "") throw new KimUiError("say which control: name, type or id");
        var hits = Find(w);
        // Labels often repeat the name of the control next to them.
        if (S("type") == "" && hits.Count > 1) { var act = hits.Where(n => n.Type != "Text" && n.Type != "Custom" && n.Type != "Pane" && n.Type != "Group").ToList(); if (act.Count > 0) hits = act; }
        var vis = hits.Where(n => !Hidden(n)).ToList(); if (vis.Count > 0) hits = vis;
        if (hits.Count == 0) throw new KimUiError("no control '" + S("name") + "'" + (S("type") != "" ? " of type " + S("type") : "") + " in '" + w.Title + "'" + (visited >= I("limit", 6000) ? " (search stopped at " + visited + " controls)" : ""));
        int nth = I("nth", -1);
        if (nth >= 0) { if (nth >= hits.Count) throw new KimUiError("only " + hits.Count + " matches"); return hits[nth]; }
        // A list row and the text cell inside it are one thing to the user.
        if (hits.Count > 1 && hits.Skip(1).All(h => { for (var p = h.Parent; p != null; p = p.Parent) if (p == hits[0]) return true; return false; })) return hits[0];
        if (hits.Count > 1) throw new KimUiError(hits.Count + " controls match; add type, within or nth: " + new JavaScriptSerializer().Serialize(hits.Take(8).Select(Describe).ToList()));
        return hits[0];
    }

    // ---------- actions ----------
    static T Pat<T>(IUIAutomationElement e, int p) where T : class { return e.GetCurrentPattern(p) as T; }

    // A menu item that opens a modal dialog returns only when that dialog closes: run it aside and go on.
    static bool RunAside(Action a, int ms, out string error)
    {
        Exception ex = null;
        var t = new Thread(() => { try { DpiAware(); a(); } catch (Exception e) { ex = e; } }) { IsBackground = true };
        t.SetApartmentState(ApartmentState.MTA); t.Start();
        bool done = t.Join(ms);
        error = done && ex != null ? ex.GetType().Name + ": " + ex.Message : null;
        return done;
    }

    static string StateOf(IUIAutomationElement e)
    {
        try { var t = Pat<IUIAutomationTogglePattern>(e, 10015); if (t != null) return t.CurrentToggleState == ToggleState.ToggleState_On ? "On" : "Off"; } catch { }
        try { var s = Pat<IUIAutomationSelectionItemPattern>(e, 10010); if (s != null) return s.CurrentIsSelected != 0 ? "Selected" : "NotSelected"; } catch { }
        return "";
    }

    static void Press(Win w, Dictionary<string, object> res)
    {
        var n = FindOne(w);
        if (n.E.CachedIsEnabled == 0) throw new KimUiError("'" + n.Name + "' is greyed out");
        if (Regex.IsMatch(n.Name, "publish", RegexOptions.IgnoreCase)) throw new KimUiError("refused: publishing is the user's step");
        string how = S("how"), before = StateOf(n.E);
        object want; bool hasWant = q.TryGetValue("checked", out want) && want is bool;
        res["control"] = Describe(n); if (before != "") res["before"] = before;
        if (hasWant && (before == "On" || before == "Off") && (before == "On") == (bool)want) { res["note"] = "already " + before; res["after"] = before; return; }

        var old = new HashSet<long>(Windows().Select(x => x.H.ToInt64()));
        var toggle = Pat<IUIAutomationTogglePattern>(n.E, 10015);
        var select = Pat<IUIAutomationSelectionItemPattern>(n.E, 10010);
        var expand = Pat<IUIAutomationExpandCollapsePattern>(n.E, 10005);
        var invoke = Pat<IUIAutomationInvokePattern>(n.E, 10000);
        if (how == "" || how == "auto")
        {
            // A posted click is what a real one is, without the cursor. The UI Automation calls are the fallback for
            // a minimized window. They have traps in Qt: Toggle() flips a toolbar button's mark but its tool never
            // starts, and a dialog opened from inside Invoke() shows no controls to UI Automation.
            if (!w.Min && !Hidden(n) && n.Type != "TabItem") how = "click";
            else if (select != null && (n.Type == "TabItem" || n.Type == "ListItem" || n.Type == "RadioButton" || n.Type == "TreeItem" || n.Type == "DataItem")) how = "select";
            else if (invoke != null) how = "invoke";
            else if (expand != null) how = "expand";
            else if (select != null) how = "select";
            else throw new KimUiError("'" + n.Name + "' (" + n.Type + ") offers nothing to press");
        }
        Action act;
        if (how == "click") act = () => MouseClick(w, n, false);
        else if (how == "toggle" && toggle != null) act = () => toggle.Toggle();
        else if (how == "invoke" && invoke != null) act = () => invoke.Invoke();
        else if (how == "select" && select != null) act = () => select.Select();
        else if (how == "expand" && expand != null) act = () => expand.Expand();
        else throw new KimUiError("'" + n.Name + "' has no '" + how + "'");
        string err; bool done = RunAside(act, 2500, out err);
        res["how"] = how;
        if (err != null) throw new KimUiError("press failed (" + how + "): " + err);
        if (!done) res["stillRunning"] = true; // a modal dialog opened, or Workbench is busy
        Thread.Sleep(I("waitMs", 400)); // animateClick() fires 100 ms later
        if (done) { string after = null, e2; RunAside(() => { after = StateOf(n.E); }, 1500, out e2); if (!string.IsNullOrEmpty(after)) res["after"] = after; }
        var fresh = Windows().Where(x => !old.Contains(x.H.ToInt64())).Select(Describe).ToList();
        if (fresh.Count > 0) res["opened"] = fresh;
        // Workbench's tool buttons do not go off when pressed again, only when another tool is chosen.
        object now;
        if (hasWant && fresh.Count == 0 && res.TryGetValue("after", out now) && ((string)now == "On" || (string)now == "Off") && ((string)now == "On") != (bool)want)
            throw new KimUiError("pressed, but '" + n.Name + "' is still " + now + ((string)now == "On" ? " (a tool button goes off when another tool is chosen)" : ""));
    }

    static void SetText(Win w, Dictionary<string, object> res)
    {
        var n = FindOne(w);
        var v = Pat<IUIAutomationValuePattern>(n.E, 10002);
        if (v == null) throw new KimUiError("'" + n.Name + "' (" + n.Type + ") takes no text");
        if (v.CurrentIsReadOnly != 0) throw new KimUiError("'" + n.Name + "' is read-only (use its ... button)");
        res["before"] = v.CurrentValue;
        v.SetValue(S("text")); Thread.Sleep(150);
        res["after"] = v.CurrentValue;
        if (v.CurrentValue != S("text") && !B("mayChange")) throw new KimUiError("the field did not take the text; it holds '" + v.CurrentValue + "'");
    }

    // Mouse messages posted to the window itself: the real cursor stays where the user has it.
    static void MouseClick(Win w, Node n, bool right)
    {
        if (w.Min) throw new KimUiError("'" + w.Title + "' is minimized; mouse messages need it open (it may be behind other windows)");
        if (n.E.CurrentIsOffscreen != 0) throw new KimUiError("'" + n.Name + "' is not visible in its window (closed tab or scrolled away)");
        var r = n.E.CurrentBoundingRectangle; POINT p; p.X = (r.left + r.right) / 2; p.Y = (r.top + r.bottom) / 2;
        ScreenToClient(w.H, ref p);
        var l = new IntPtr((p.Y << 16) | (p.X & 0xFFFF));
        PostMessage(w.H, 0x200, IntPtr.Zero, l);
        PostMessage(w.H, right ? 0x204u : 0x201u, new IntPtr(right ? 2 : 1), l);
        PostMessage(w.H, right ? 0x205u : 0x202u, IntPtr.Zero, l);
    }

    static void ContextMenu(Win w, Dictionary<string, object> res)
    {
        var n = FindOne(w);
        res["control"] = Describe(n);
        var old = new HashSet<long>(Windows().Select(x => x.H.ToInt64()));
        // Selected first, and checked: menu commands act on the selected item, which may not be the clicked one.
        MouseClick(w, n, false); Thread.Sleep(200);
        var s = Pat<IUIAutomationSelectionItemPattern>(n.E, 10010);
        if (s != null && s.CurrentIsSelected == 0) throw new KimUiError("could not select '" + n.Name + "'; menu not opened");
        if (s == null) { res["selectionUnknown"] = true; if (B("mustSelect")) throw new KimUiError("cannot tell whether '" + n.Name + "' is selected; menu not opened"); }
        MouseClick(w, n, true);
        for (int i = 0; i < 20; i++)
        {
            Thread.Sleep(100);
            var p = Windows().FirstOrDefault(x => !old.Contains(x.H.ToInt64()) && x.Cls.StartsWith("Qt"));
            if (p == null) continue;
            res["menu"] = Describe(p);
            visited = 0;
            var items = Walk(Root(p), true, 4, 200).Where(x => x.Type == "MenuItem" && x.Name != "").ToList();
            // A menu left open can close on its own, so the item is chosen in the same call.
            string pick = Clean(S("pick"));
            if (pick == "") { res["items"] = items.Select(Describe).ToList(); return; }
            var it = items.FirstOrDefault(x => x.Name.Equals(pick, StringComparison.OrdinalIgnoreCase));
            if (it == null || it.E.CachedIsEnabled == 0)
            {
                PostKey(p.H, 0x1B);
                throw new KimUiError((it == null ? "no menu item '" : "greyed out: '") + pick + "'; menu closed. Items: " + string.Join(" | ", items.Select(x => x.Name)));
            }
            old.Add(p.H.ToInt64());
            // A posted click, not Invoke(): a dialog opened from inside a UI Automation call shows no controls to UI Automation.
            MouseClick(p, it, false);
            res["picked"] = it.Name;
            Thread.Sleep(I("waitMs", 600));
            var fresh = Windows().Where(x => !old.Contains(x.H.ToInt64()) && x.Title != "").Select(Describe).ToList();
            if (fresh.Count > 0) res["opened"] = fresh;
            return;
        }
        throw new KimUiError("no menu opened");
    }

    static readonly Dictionary<string, int> Keys = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase) {
        { "enter", 0x0D }, { "return", 0x0D }, { "escape", 0x1B }, { "esc", 0x1B }, { "tab", 9 }, { "space", 0x20 }, { "up", 0x26 }, { "down", 0x28 }, { "left", 0x25 }, { "right", 0x27 },
        { "home", 0x24 }, { "end", 0x23 }, { "pageup", 0x21 }, { "pagedown", 0x22 }, { "f2", 0x71 }, { "f5", 0x74 } };

    static void PostKey(IntPtr h, int vk)
    {
        uint sc = MapVirtualKey((uint)vk, 0); bool ext = vk >= 0x21 && vk <= 0x28;
        long l = 1 | (sc << 16) | (ext ? 1L << 24 : 0);
        PostMessage(h, 0x100, new IntPtr(vk), new IntPtr(l));
        PostMessage(h, 0x101, new IntPtr(vk), new IntPtr(unchecked((int)(l | 0xC0000000L))));
    }

    static void Key(Win w, Dictionary<string, object> res)
    {
        int vk; if (!Keys.TryGetValue(S("key"), out vk)) throw new KimUiError("key must be one of: " + string.Join(", ", Keys.Keys));
        // Without modifiers only: posted Ctrl/Shift would read the user's real keyboard.
        PostKey(w.H, vk);
        Thread.Sleep(I("waitMs", 300));
        res["sent"] = S("key");
    }

    static bool Flat(Bitmap b, int top)
    {
        // A Qt window that was never repainted is one colour below its title bar.
        int same = 0, total = 0; Color c0 = b.GetPixel(b.Width / 2, Math.Min(b.Height - 1, top + 10));
        for (int y = top; y < b.Height - 4; y += 7) for (int x = 10; x < b.Width - 10; x += 7) { total++; var c = b.GetPixel(x, y); if (Math.Abs(c.R - c0.R) + Math.Abs(c.G - c0.G) + Math.Abs(c.B - c0.B) < 6) same++; }
        return total > 0 && same >= total * 0.995;
    }

    static void Shot(Win w, Dictionary<string, object> res)
    {
        if (w.Min) throw new KimUiError("'" + w.Title + "' is minimized; it has no picture");
        int W = w.R.R - w.R.L, H = w.R.B - w.R.T; bool flat = true;
        using (var b = new Bitmap(W, H, PixelFormat.Format32bppRgb))
        {
            for (int i = 0; i < 4 && flat; i++)
            {
                RedrawWindow(w.H, IntPtr.Zero, IntPtr.Zero, 0x0001 | 0x0080 | 0x0400); // invalidate, all children, frame
                Thread.Sleep(i == 0 ? 120 : 400);
                using (var g = Graphics.FromImage(b)) { var dc = g.GetHdc(); bool ok = PrintWindow(w.H, dc, 2); g.ReleaseHdc(dc); if (!ok) throw new KimUiError("PrintWindow failed"); }
                flat = Flat(b, 40);
            }
            b.Save(S("file"), ImageFormat.Png);
        }
        res["file"] = S("file"); res["size"] = W + "x" + H;
        if (flat) res["note"] = "the window has not painted itself; read it with action list instead";
    }

    public static string Run(int processId, string allowedProcess, string json)
    {
        var ser = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        var res = new Dictionary<string, object>();
        try
        {
            DpiAware();
            string pn; try { pn = Process.GetProcessById(processId).ProcessName; } catch { throw new KimUiError("process " + processId + " is gone"); }
            if (!Regex.IsMatch(pn, allowedProcess, RegexOptions.IgnoreCase)) throw new KimUiError("refused: process " + processId + " is " + pn + ", not Workbench");
            pid = (uint)processId;
            q = ser.Deserialize<Dictionary<string, object>>(json);
            string action = S("action");
            if (action == "windows") { res["windows"] = Windows().Select(Describe).ToList(); res["ok"] = true; return ser.Serialize(res); }

            InitCache();
            var w = PickWindow();
            res["window"] = w.Title == "" ? "(popup)" : w.Title; res["hwnd"] = w.H.ToInt64();
            POINT c0; GetCursorPos(out c0); IntPtr fg0 = GetForegroundWindow(), back = IntPtr.Zero; uint fp0; GetWindowThreadProcessId(fg0, out fp0);
            if (fg0 != IntPtr.Zero && fp0 != pid) back = userWindow = fg0;
            else if (fp0 == pid && knownPid == pid && !knownWindows.Contains(fg0.ToInt64()) && (DateTime.UtcNow - knownAt).TotalSeconds < 60 && IsWindowVisible(userWindow)) back = userWindow;
            if (action == "shot") { Shot(w, res); res["ok"] = true; return ser.Serialize(res); }
            if (action == "list")
            {
                var hits = Find(w); int max = I("max", 150); bool hid = B("hidden");
                if (!hid) hits = hits.Where(n => !Hidden(n)).ToList();
                // Unnamed layout boxes only add noise.
                if (S("type") == "") hits = hits.Where(n => n.Name != "" || Cached(n.E, pValue) != null || n.Type == "Button" || n.Type == "Edit" || n.Type == "ComboBox" || n.Type == "CheckBox").ToList();
                res["count"] = hits.Count; res["controls"] = hits.Take(max).Select(n => { var d = Describe(n); if (B("ids")) d["id"] = n.Id; return d; }).ToList();
                if (hits.Count > max) res["note"] = "first " + max + " of " + hits.Count + "; narrow it with name, type or within";
                res["ok"] = true; return ser.Serialize(res);
            }
            if (!w.Enabled) throw new KimUiError("'" + w.Title + "' is blocked by an open dialog: " + string.Join(" | ", Windows().Where(x => x.Enabled && x.Owner != IntPtr.Zero && x.Title != "").Select(x => x.Title)));
            GuardWindow(w); visited = 0;
            if (action == "press") Press(w, res);
            else if (action == "set") SetText(w, res);
            else if (action == "contextmenu") ContextMenu(w, res);
            else if (action == "key") Key(w, res);
            else if (action == "restore")
            {
                // Open a minimized window behind all others, so that it can be clicked without covering anything.
                if (w.Min) { ShowWindow(w.H, 4); SetWindowPos(w.H, new IntPtr(1), 0, 0, 0, 0, 0x0013); res["restoredBehind"] = true; }
            }
            else throw new KimUiError("unknown action '" + action + "'");
            res["ok"] = true;
            // A new dialog may come to the front by itself (Windows allows it when the user has been idle): give the
            // keyboard back to the window that had it.
            IntPtr fg1 = GetForegroundWindow(); uint fp; GetWindowThreadProcessId(fg1, out fp);
            if (back != IntPtr.Zero && fg1 != back && fp == pid)
            {
                GiveBack(back);
                res["focus"] = GetForegroundWindow() == back ? "taken by the dialog, given back" : "taken by the dialog";
            }
            knownWindows = new HashSet<long>(Windows().Select(x => x.H.ToInt64())); knownPid = (uint)pid; knownAt = DateTime.UtcNow;
            POINT c1; GetCursorPos(out c1);
            if (B("debug")) res["cursorMoved"] = c1.X != c0.X || c1.Y != c0.Y;
        }
        catch (KimUiError e) { res["ok"] = false; res["error"] = e.Message; }
        catch (Exception e) { res["ok"] = false; res["error"] = e.GetType().Name + ": " + e.Message; }
        return ser.Serialize(res);
    }
}
