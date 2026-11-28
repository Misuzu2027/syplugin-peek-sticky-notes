using System;
using System.Globalization;
using System.Runtime.InteropServices;

public static class StickyWindowBorder
{
    private const uint BorderColor = 34; // DWMWA_BORDER_COLOR
    private const uint DefaultColor = 0xffffffff; // DWMWA_COLOR_DEFAULT

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, uint attribute, ref uint value, uint size);

    public static void Run(uint expectedProcessId)
    {
        string line;
        while ((line = Console.ReadLine()) != null)
        {
            string[] parts = line.Split(' ');
            uint color = DefaultColor;
            if (parts.Length == 3 && parts[0] == "color")
            {
                uint rgb;
                if (parts[2].Length != 6 || !UInt32.TryParse(parts[2], NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out rgb))
                    continue;
                // COLORREF stores the red channel in the least significant byte.
                color = ((rgb & 0xff) << 16) | (rgb & 0xff00) | (rgb >> 16);
            }
            else if (parts.Length != 2 || parts[0] != "restore")
                continue;

            ulong handle;
            if (!UInt64.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out handle) ||
                handle == 0 || (IntPtr.Size == 4 && handle > UInt32.MaxValue))
                continue;

            IntPtr hwnd = IntPtr.Size == 8 ? new IntPtr(unchecked((long)handle)) : new IntPtr(unchecked((int)handle));
            uint owner;
            if (GetWindowThreadProcessId(hwnd, out owner) == 0 || owner != expectedProcessId)
                continue;

            // COLOR_NONE can expose a light line next to the client area. Paint it to match the paper.
            DwmSetWindowAttribute(hwnd, BorderColor, ref color, sizeof(uint));
        }
    }
}
