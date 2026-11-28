using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

public static class StickyFullscreen
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Rect
    {
        public int Left, Top, Right, Bottom;

        public bool Covers(Rect other)
        {
            const int tolerance = 2;
            return Left <= other.Left + tolerance && Top <= other.Top + tolerance
                && Right >= other.Right - tolerance && Bottom >= other.Bottom - tolerance;
        }

        public bool Matches(Rect other) { return Covers(other) && other.Covers(this); }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MonitorInfo
    {
        public uint Size;
        public Rect Bounds, WorkArea;
        public uint Flags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WindowInfo
    {
        public uint Size;
        public Rect Frame, Client;
        public uint Style, ExtendedStyle, Status, BorderX, BorderY;
        public ushort Atom, Version;
    }

    private sealed class Display
    {
        public IntPtr Monitor;
        public MonitorInfo Info;
        public bool Covered, Fullscreen;
    }

    private delegate bool MonitorCallback(IntPtr monitor, IntPtr dc, IntPtr bounds, IntPtr data);
    private delegate void WindowEventCallback(IntPtr hook, uint kind, IntPtr window, int objectId, int childId, uint thread, uint time);

    [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonitorCallback callback, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Auto)] private static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern IntPtr GetTopWindow(IntPtr parent);
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr window, uint command);
    [DllImport("user32.dll")] private static extern IntPtr GetDesktopWindow();
    [DllImport("user32.dll")] private static extern IntPtr GetShellWindow();
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] private static extern bool GetWindowInfo(IntPtr window, ref WindowInfo info);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder name, int capacity);
    [DllImport("user32.dll")] private static extern IntPtr SetWinEventHook(uint first, uint last, IntPtr module, WindowEventCallback callback, uint process, uint thread, uint flags);
    [DllImport("user32.dll")] private static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr window, uint attribute, out uint value, uint size);
    [DllImport("shell32.dll")] private static extern int SHQueryUserNotificationState(out uint state);

    private const uint NextWindow = 2;
    private const uint Maximized = 0x01000000;
    private const uint CaptionOrResizeFrame = 0x00C40000;
    private const uint ChildWindow = 0x40000000;
    private const uint Transparent = 0x00000020;
    private const uint Cloaked = 14;
    private const uint ExclusiveFullscreen = 3;
    private static IntPtr exclusiveWindow;

    private static string Snapshot()
    {
        var displays = new List<Display>();
        bool enumerated = EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (monitor, dc, bounds, data) =>
        {
            var info = new MonitorInfo { Size = (uint)Marshal.SizeOf(typeof(MonitorInfo)) };
            if (!GetMonitorInfo(monitor, ref info)) return false;
            displays.Add(new Display { Monitor = monitor, Info = info });
            return true;
        }, IntPtr.Zero);
        if (!enumerated || displays.Count == 0) return "null";

        var shell = GetShellWindow();
        var desktop = GetDesktopWindow();
        var visited = new HashSet<IntPtr>();
        var name = new StringBuilder(80);
        // Walk the z-order so a normal window replacing fullscreen on just one display is recognized.
        for (var window = GetTopWindow(IntPtr.Zero); window != IntPtr.Zero && visited.Add(window); window = GetWindow(window, NextWindow))
        {
            if (window == shell || window == desktop || !IsWindowVisible(window) || IsIconic(window)) continue;
            var info = new WindowInfo { Size = (uint)Marshal.SizeOf(typeof(WindowInfo)) };
            if (!GetWindowInfo(window, ref info) || (info.Style & ChildWindow) != 0 || (info.ExtendedStyle & Transparent) != 0) continue;
            if (!displays.Exists(display => !display.Covered && info.Frame.Covers(display.Info.WorkArea))) continue;
            uint cloaked;
            if (DwmGetWindowAttribute(window, Cloaked, out cloaked, sizeof(uint)) == 0 && cloaked != 0) continue;
            name.Clear();
            GetClassName(window, name, name.Capacity);
            string className = name.ToString();
            if (className == "WorkerW" || className == "Progman" || className == "Shell_TrayWnd" || className == "Shell_SecondaryTrayWnd") continue;

            foreach (var display in displays)
            {
                if (display.Covered || !info.Frame.Covers(display.Info.WorkArea)) continue;
                display.Covered = true;
                // Chromium can keep WS_MAXIMIZE when F11 removes the caption and resize frame.
                bool borderlessFullscreen = (info.Style & CaptionOrResizeFrame) == 0 && info.Frame.Matches(display.Info.Bounds);
                display.Fullscreen = info.Client.Covers(display.Info.Bounds)
                    && ((info.Style & Maximized) == 0 || borderlessFullscreen);
            }
            if (displays.TrueForAll(display => display.Covered)) break;
        }

        uint notificationState;
        if (SHQueryUserNotificationState(out notificationState) == 0 && notificationState == ExclusiveFullscreen)
        {
            // Keep the originating window when focus moves across monitors during exclusive fullscreen.
            if (exclusiveWindow == IntPtr.Zero || MonitorFromWindow(exclusiveWindow, 0) == IntPtr.Zero)
                exclusiveWindow = GetForegroundWindow();
            IntPtr monitor = MonitorFromWindow(exclusiveWindow, 0);
            var display = displays.Find(candidate => candidate.Monitor == monitor);
            if (display == null) return "null";
            display.Fullscreen = true;
        }
        else exclusiveWindow = IntPtr.Zero;

        var output = new StringBuilder("[");
        foreach (var display in displays)
        {
            if (output.Length > 1) output.Append(',');
            Rect bounds = display.Info.Bounds;
            output.AppendFormat(CultureInfo.InvariantCulture, "[{0},{1},{2},{3},{4}]", bounds.Left, bounds.Top,
                bounds.Right - bounds.Left, bounds.Bottom - bounds.Top, display.Fullscreen ? "true" : "false");
        }
        return output.Append(']').ToString();
    }

    public static void Run()
    {
        // Win32 window and monitor geometry must be in physical pixels regardless of scaling.
        SetThreadDpiAwarenessContext(new IntPtr(-4));
        var clock = Stopwatch.StartNew();
        long lastSample = -1000, lastOutput = -1000;
        string previous = null;
        Action sample = () =>
        {
            var now = clock.ElapsedMilliseconds;
            if (now - lastSample < 20) return;
            lastSample = now;
            string snapshot = Snapshot();
            if (snapshot != previous || now - lastOutput >= 800)
            {
                try
                {
                    Console.WriteLine(snapshot);
                    Console.Out.Flush();
                }
                catch (IOException)
                {
                    Application.ExitThread();
                }
                previous = snapshot;
                lastOutput = now;
            }
        };
        var hooks = new List<IntPtr>();
        WindowEventCallback changed = (hook, kind, window, objectId, childId, thread, time) =>
        {
            if (objectId == 0 && childId == 0) sample();
        };
        try
        {
            // Foreground, minimize end/start, show/hide, reorder and window geometry changes.
            foreach (uint kind in new uint[] { 0x0003, 0x0016, 0x0017, 0x8002, 0x8003, 0x8004, 0x800B })
                hooks.Add(SetWinEventHook(kind, kind, IntPtr.Zero, changed, 0, 0, 0));
            using (var timer = new Timer { Interval = 100 })
            {
                timer.Tick += (sender, args) => sample();
                timer.Start();
                sample();
                Application.Run();
            }
        }
        finally
        {
            foreach (var hook in hooks) if (hook != IntPtr.Zero) UnhookWinEvent(hook);
            GC.KeepAlive(changed);
        }
    }
}
