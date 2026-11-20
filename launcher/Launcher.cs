using System;
using System.Diagnostics;
using System.IO;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string bat = Path.Combine(dir, "启动游戏.bat");
        var psi = new ProcessStartInfo
        {
            FileName = bat,
            WorkingDirectory = dir,
            UseShellExecute = true,
        };
        Process.Start(psi);
    }
}
