using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace Studio
{
    public static class Keyboard
    {
        [StructLayout(LayoutKind.Sequential)]
        struct GuiInfo
        {
            public int size, flags;
            public IntPtr active, focus, capture, menu, move, caret;
            public int left, top, right, bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct LastInput { public uint size, time; }

        [StructLayout(LayoutKind.Sequential)]
        struct Key
        {
            public ushort code, scan;
            public uint flags, time;
            public UIntPtr extra;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct Input
        {
            public uint type;
            public Key key;
            // The INPUT union also fits MOUSEINPUT, eight bytes larger on both x86 and x64.
            public uint padding1, padding2;
        }

        [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GuiInfo info);
        [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput input);
        [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
        [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent, IntPtr child);
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, IntPtr process);
        [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
        [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool attach);
        [DllImport("user32.dll")] static extern uint MapVirtualKey(uint key, uint type);
        [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] inputs, int size);

        static bool Idle()
        {
            var last = new LastInput { size = (uint)Marshal.SizeOf(typeof(LastInput)) };
            if (!GetLastInputInfo(ref last) || unchecked((uint)Environment.TickCount - last.time) < 750) return false;
            foreach (int key in new[] { 0x10, 0x11, 0x12, 0x5b, 0x5c }) // Shift, Ctrl, Alt, Windows
                if (GetAsyncKeyState(key) < 0) return false;
            return true;
        }

        static void Activate(IntPtr window, IntPtr foreground)
        {
            uint current = GetCurrentThreadId();
            uint front = GetWindowThreadProcessId(foreground, IntPtr.Zero);
            bool attached = AttachThreadInput(current, front, true);
            try { SetForegroundWindow(window); }
            finally { if (attached) AttachThreadInput(current, front, false); }
        }

        public static void Press(IntPtr window, byte[] keys, Action requestActivation)
        {
            if (window == IntPtr.Zero) throw new InvalidOperationException("Studio has no main window");
            var down = new Input[keys.Length];
            var up = new Input[keys.Length];
            for (int i = 0; i < keys.Length; i++)
            {
                var key = new Key { code = keys[i], scan = (ushort)MapVirtualKey(keys[i], 0) };
                down[i] = new Input { type = 1, key = key };
                key.flags = 2;
                up[keys.Length - i - 1] = new Input { type = 1, key = key };
            }

            Application.DoEvents(); // Create this thread's message queue before AttachThreadInput.
            var info = new GuiInfo { size = Marshal.SizeOf(typeof(GuiInfo)) };
            var wait = Stopwatch.StartNew();
            string reason = "desktop is busy";
            while (wait.ElapsedMilliseconds < 20000)
            {
                Thread.Sleep(50);
                if (!Idle()) { reason = "desktop is busy"; continue; }
                IntPtr front = GetForegroundWindow();
                if (front != window)
                {
                    reason = "Studio is not in the foreground";
                    // AppActivate may report success before the foreground actually changes.
                    requestActivation();
                    front = GetForegroundWindow();
                    if (front != IntPtr.Zero && front != window) Activate(window, front);
                    continue;
                }
                // The editor can have DOM focus even while another window receives native input.
                if (!GetGUIThreadInfo(0, ref info) || info.active != window || !IsChild(window, info.focus))
                {
                    reason = "Studio's WebView2 child does not have keyboard focus";
                    continue;
                }
                int size = Marshal.SizeOf(typeof(Input));
                if (GetForegroundWindow() != window) continue;
                // Queue the entire chord together so other input cannot split Ctrl from Tab.
                uint sent = SendInput((uint)down.Length, down, size);
                if (sent == 0) throw new InvalidOperationException("Windows rejected keyboard input");
                uint released;
                try { Thread.Sleep(40); }
                finally { released = SendInput((uint)up.Length, up, size); }
                if (sent != down.Length || released != up.Length) throw new InvalidOperationException("Incomplete keyboard input");
                return;
            }
            throw new TimeoutException(reason);
        }
    }
}
