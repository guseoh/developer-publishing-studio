// Developer Publishing Studio for Windows: one window around the local Studio server.
// Built on this computer by `npm run app` with the C# 5 compiler that is part of Windows.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Developer Publishing Studio")]
[assembly: AssemblyProduct("Developer Publishing Studio")]
[assembly: AssemblyVersion("1.0.0.0")]

static class Program
{
    [STAThread]
    static void Main()
    {
        string data = Environment.GetEnvironmentVariable("STUDIO_DATA_DIR");
        if (String.IsNullOrEmpty(data)) data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "DeveloperPublishingStudio");
        data = Path.GetFullPath(data);
        string name = "DeveloperPublishingStudio-" + data.ToLowerInvariant().Replace('\\', '/');
        bool first;
        using (EventWaitHandle show = new EventWaitHandle(false, EventResetMode.AutoReset, name, out first))
        {
            if (!first)
            {
                // Already open: that window comes to the front instead.
                Native.AllowSetForegroundWindow(-1);
                show.Set();
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new StudioWindow(data, show));
        }
    }
}

sealed class StudioWindow : Form
{
    readonly string data;
    readonly string boundsFile;
    readonly WebView2 view = new WebView2();
    readonly Label message = new Label();
    readonly StringBuilder output = new StringBuilder();
    readonly Job job = new Job();
    Process server;
    string origin;
    bool pageReady;
    bool closing;
    bool mayClose;
    int attempts;

    public StudioWindow(string data, EventWaitHandle show)
    {
        this.data = data;
        boundsFile = Path.Combine(data, "window.txt");
        Text = "Publishing Studio";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleMode = AutoScaleMode.None;
        MinimumSize = new Size(720, 480);
        RestoreBounds_();
        bool dark = SystemIsDark();
        Paint_(dark ? "#1c1f24" : "#ffffff", dark);

        message.Dock = DockStyle.Fill;
        message.TextAlign = ContentAlignment.MiddleCenter;
        message.Font = new Font("Malgun Gothic", 11F);
        message.ForeColor = dark ? Color.FromArgb(160, 168, 181) : Color.FromArgb(86, 94, 107);
        message.Text = "Studio를 시작하고 있습니다";
        view.Dock = DockStyle.Fill;
        view.Visible = false;
        Controls.Add(view);
        Controls.Add(message);

        ThreadPool.RegisterWaitForSingleObject(show, delegate { OnUi(BringForward); }, null, Timeout.Infinite, false);
        Load += async delegate { await Start(); };
        FormClosing += OnClosing;
    }

    async Task Start()
    {
        try
        {
            Task<string> address = StartServer();
            CoreWebView2EnvironmentOptions options = new CoreWebView2EnvironmentOptions();
            int port;
            // Only for tests, which drive the window through this port.
            if (Int32.TryParse(Environment.GetEnvironmentVariable("STUDIO_DEBUG_PORT"), out port)) options.AdditionalBrowserArguments = "--remote-debugging-port=" + port;
            CoreWebView2Environment environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(data, "webview"), options);
            await view.EnsureCoreWebView2Async(environment);
            CoreWebView2 web = view.CoreWebView2;
            web.Settings.IsStatusBarEnabled = false;
            // Ctrl+F, Ctrl+P, F5 and the like belong to the editor, not to a browser.
            web.Settings.AreBrowserAcceleratorKeysEnabled = false;
            web.Settings.IsPasswordAutosaveEnabled = false;
            web.Settings.IsGeneralAutofillEnabled = false;
            web.DocumentTitleChanged += delegate { if (pageReady) Text = web.DocumentTitle; };
            web.WebMessageReceived += OnMessage;
            web.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; OpenOutside(e.Uri); };
            web.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e)
            {
                if (origin == null || e.Uri.StartsWith(origin + "/", StringComparison.Ordinal)) return;
                e.Cancel = true;
                OpenOutside(e.Uri);
            };
            web.NavigationCompleted += delegate
            {
                pageReady = true;
                view.Visible = true;
                message.Visible = false;
                view.Focus();
            };
            web.ProcessFailed += delegate(object sender, CoreWebView2ProcessFailedEventArgs e)
            {
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) web.Reload();
            };
            string url = await address;
            if (closing) return;
            origin = new Uri(url).GetLeftPart(UriPartial.Authority);
            web.Navigate(url);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            Fail("Microsoft Edge WebView2 런타임이 필요합니다. Microsoft 사이트에서 설치한 뒤 다시 열어 주세요.");
        }
        catch (Exception error)
        {
            Record(error);
            Fail(error.Message);
        }
    }

    /// Starts the server without a console window and waits for the address it prints.
    Task<string> StartServer()
    {
        TaskCompletionSource<string> address = new TaskCompletionSource<string>();
        // Written by `npm run app`: the path of node.exe, then the folder of Studio.
        string[] paths = File.ReadAllLines(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "studio.txt"), Encoding.UTF8);
        string main = Path.Combine(paths[1], "src", "server", "main.ts");
        if (!File.Exists(paths[0])) throw new Exception("Node.js를 찾을 수 없습니다.\n" + paths[0]);
        if (!File.Exists(main)) throw new Exception("Studio 폴더를 찾을 수 없습니다. 폴더를 옮겼다면 그 폴더에서 npm run app을 다시 실행해 주세요.\n" + paths[1]);
        ProcessStartInfo info = new ProcessStartInfo(paths[0], "\"" + main + "\" --app --no-open");
        info.WorkingDirectory = paths[1];
        info.UseShellExecute = false;
        info.CreateNoWindow = true;
        info.RedirectStandardInput = info.RedirectStandardOutput = info.RedirectStandardError = true;
        info.StandardOutputEncoding = info.StandardErrorEncoding = Encoding.UTF8;
        server = new Process();
        server.StartInfo = info;
        server.EnableRaisingEvents = true;
        DataReceivedEventHandler read = delegate(object sender, DataReceivedEventArgs e)
        {
            if (e.Data == null) return;
            lock (output)
            {
                output.AppendLine(e.Data);
                if (output.Length > 20000) output.Remove(0, output.Length - 10000);
            }
            Match match = Regex.Match(e.Data, @"http://127\.0\.0\.1:\d+/\?token=\S+");
            if (match.Success) address.TrySetResult(match.Value);
        };
        server.OutputDataReceived += read;
        server.ErrorDataReceived += read;
        server.Exited += delegate
        {
            // The output can still be on its way when the process has ended.
            server.WaitForExit();
            string text;
            lock (output) text = output.ToString().Trim();
            if (text.Length > 1500) text = text.Substring(text.Length - 1500);
            address.TrySetException(new Exception("Studio를 시작하지 못했습니다.\n\n" + text));
        };
        server.Start();
        // Also ends the server and the preview if this window is killed.
        job.Add(server);
        server.BeginOutputReadLine();
        server.BeginErrorReadLine();
        return address.Task;
    }

    /// The page tells its colours and whether the window may close.
    void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (origin == null || !e.Source.StartsWith(origin + "/", StringComparison.Ordinal)) return;
        string text;
        try { text = e.TryGetWebMessageAsString(); } catch (ArgumentException) { return; }
        Match theme = Regex.Match(text, "^theme (#[0-9a-f]{6}) (dark|light)$");
        if (theme.Success) Paint_(theme.Groups[1].Value, theme.Groups[2].Value == "dark");
        else if (text == "close") { mayClose = true; Close(); }
        else if (text == "stay") closing = false;
    }

    void OnClosing(object sender, FormClosingEventArgs e)
    {
        SaveBounds();
        // Only a shutdown cannot wait. Closing from the task manager is not "UserClosing", but it can.
        bool asked = e.CloseReason != CloseReason.WindowsShutDown && pageReady && !mayClose;
        if (asked)
        {
            e.Cancel = true;
            if (closing) return;
            closing = true;
            int attempt = ++attempts;
            // The page saves first. It answers "close", or "stay" when it has a question.
            view.CoreWebView2.PostWebMessageAsString("closing");
            System.Windows.Forms.Timer patience = new System.Windows.Forms.Timer();
            patience.Interval = 5000;
            patience.Tick += delegate
            {
                patience.Dispose();
                if (closing && !mayClose && attempt == attempts) { mayClose = true; Close(); }
            };
            patience.Start();
            return;
        }
        closing = true;
        Hide();
        try
        {
            if (server != null && !server.HasExited)
            {
                server.StandardInput.Close();
                server.WaitForExit(5000);
            }
        }
        catch (Exception) { }
        job.Dispose();
    }

    /// Keeps the last failure in app.log, because there is no terminal to look at.
    void Record(Exception error)
    {
        string text;
        lock (output) text = output.ToString();
        try { File.WriteAllText(Path.Combine(data, "app.log"), DateTime.Now.ToString("s") + "\r\n" + error + "\r\n\r\n" + text); } catch (Exception) { }
    }

    void Fail(string text)
    {
        if (closing) return;
        view.Visible = false;
        message.Visible = true;
        message.Text = text;
    }

    void BringForward()
    {
        if (WindowState == FormWindowState.Minimized) Native.ShowWindow(Handle, 9);
        Native.SetForegroundWindow(Handle);
    }

    void OnUi(Action action)
    {
        try { BeginInvoke(action); } catch (InvalidOperationException) { }
    }

    static void OpenOutside(string address)
    {
        Uri uri;
        if (!Uri.TryCreate(address, UriKind.Absolute, out uri) || (uri.Scheme != "http" && uri.Scheme != "https")) return;
        try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }).Dispose(); } catch (Exception) { }
    }

    void Paint_(string colour, bool dark)
    {
        Color back = ColorTranslator.FromHtml(colour);
        BackColor = message.BackColor = back;
        view.DefaultBackgroundColor = back;
        // Older Windows versions ignore what they do not know.
        int mode = dark ? 1 : 0;
        int caption = ColorTranslator.ToWin32(back);
        Native.DwmSetWindowAttribute(Handle, 20, ref mode, 4);
        Native.DwmSetWindowAttribute(Handle, 35, ref caption, 4);
    }

    static bool SystemIsDark()
    {
        object light = Microsoft.Win32.Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 1);
        return light is int && (int)light == 0;
    }

    void RestoreBounds_()
    {
        Rectangle area = Screen.PrimaryScreen.WorkingArea;
        Rectangle bounds = new Rectangle(area.X + area.Width / 20, area.Y + area.Height / 20, area.Width * 9 / 10, area.Height * 9 / 10);
        bool maximised = false;
        try
        {
            string[] parts = File.ReadAllText(boundsFile).Split(' ');
            Rectangle saved = new Rectangle(Int32.Parse(parts[0]), Int32.Parse(parts[1]), Int32.Parse(parts[2]), Int32.Parse(parts[3]));
            // The monitor it was on may be gone.
            Rectangle seen = Rectangle.Intersect(Screen.FromRectangle(saved).WorkingArea, saved);
            if (seen.Width > 200 && seen.Height > 200) bounds = saved;
            maximised = parts[4] == "max";
        }
        catch (Exception) { }
        StartPosition = FormStartPosition.Manual;
        Bounds = bounds;
        if (maximised) WindowState = FormWindowState.Maximized;
    }

    void SaveBounds()
    {
        try
        {
            Rectangle b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            Directory.CreateDirectory(data);
            File.WriteAllText(boundsFile, b.X + " " + b.Y + " " + b.Width + " " + b.Height + " " + (WindowState == FormWindowState.Maximized ? "max" : "normal"));
        }
        catch (Exception) { }
    }
}

/// Every process in the job ends with the job's last handle.
sealed class Job : IDisposable
{
    IntPtr handle;

    public Job()
    {
        handle = Native.CreateJobObject(IntPtr.Zero, null);
        // JOBOBJECT_EXTENDED_LIMIT_INFORMATION on 64-bit Windows; LimitFlags is at byte 16.
        int size = 144;
        IntPtr memory = Marshal.AllocHGlobal(size);
        try
        {
            Marshal.Copy(new byte[size], 0, memory, size);
            Marshal.WriteInt32(memory, 16, 0x2000); // KILL_ON_JOB_CLOSE
            if (!Native.SetInformationJobObject(handle, 9, memory, size)) throw new System.ComponentModel.Win32Exception();
        }
        finally { Marshal.FreeHGlobal(memory); }
    }

    public void Add(Process process) { Native.AssignProcessToJobObject(handle, process.Handle); }

    public void Dispose()
    {
        if (handle != IntPtr.Zero) Native.CloseHandle(handle);
        handle = IntPtr.Zero;
    }
}

static class Native
{
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int process);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)] public static extern bool SetInformationJobObject(IntPtr job, int kind, IntPtr information, int size);
    [DllImport("kernel32.dll", SetLastError = true)] public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
}
