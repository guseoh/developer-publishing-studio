using System;
using System.Diagnostics;
using System.Threading.Tasks;

// Node's shell-free spawn needs a Windows executable. Keep the original argument
// quoting and inherit the pipes used by gh api --input -.
static class FakeGh
{
    static int Main()
    {
        string command = Environment.CommandLine;
        int end = command[0] == '"' ? command.IndexOf('"', 1) + 1 : command.IndexOf(' ');
        string arguments = end < 0 ? "" : command.Substring(end);
        var start = new ProcessStartInfo
        {
            FileName = Environment.GetEnvironmentVariable("FAKE_GITHUB_NODE"),
            Arguments = "\"" + Environment.GetEnvironmentVariable("FAKE_GITHUB_SCRIPT") + "\"" + arguments,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        using (var child = Process.Start(start))
        {
            var output = child.StandardOutput.BaseStream.CopyToAsync(Console.OpenStandardOutput());
            var error = child.StandardError.BaseStream.CopyToAsync(Console.OpenStandardError());
            Console.OpenStandardInput().CopyTo(child.StandardInput.BaseStream);
            child.StandardInput.Close();
            child.WaitForExit();
            Task.WaitAll(output, error);
            return child.ExitCode;
        }
    }
}
