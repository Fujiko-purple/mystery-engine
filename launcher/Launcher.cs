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
        // 用 cmd 直接执行 bat：避免 ShellExecute 对 bat 再弹一次“未知发布者”安全警告。
        var psi = new ProcessStartInfo
        {
            FileName = "cmd.exe",
            Arguments = "/c \"" + bat + "\"",
            WorkingDirectory = dir,
            UseShellExecute = false,
        };
        Process.Start(psi);
    }
}
