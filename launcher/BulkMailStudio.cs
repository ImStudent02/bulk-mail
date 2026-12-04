using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace BulkMailLauncher
{
    static class Program
    {
        private const int DefaultPort = 3000;
        private static Process _serverProcess;
        private static NotifyIcon _trayIcon;
        private static string _appDir;
        private static string _logPath;
        private static StreamWriter _logWriter;
        private static readonly object _logLock = new object();
        private static volatile bool _stopping = false;

        [STAThread]
        static void Main(string[] args)
        {
            bool openBrowser = Array.IndexOf(args, "--no-browser") < 0;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            _appDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
            string dataDir = Path.Combine(_appDir, "data");
            Directory.CreateDirectory(dataDir);
            _logPath = Path.Combine(dataDir, "server.log");

            if (IsPortOpen("127.0.0.1", DefaultPort))
            {
                if (openBrowser) OpenUrl("http://localhost:" + DefaultPort);
                return;
            }

            string nodeExe = FindNodeExecutable();
            if (nodeExe == null)
            {
                MessageBox.Show(
                    "Node.js (node.exe) was not found in PATH or portable node\\ folder.\nInstall Node.js or place portable node.exe in node\\ before starting BulkMail Studio.",
                    "BulkMail Studio",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return;
            }
            EnsureNodeDirOnPath(nodeExe);

            string entryJs = Path.Combine(_appDir, "dist", "server", "index.js");
            if (!File.Exists(entryJs))
            {
                DialogResult buildChoice = MessageBox.Show(
                    "Production build (dist\\server\\index.js) was not found.\nBuild BulkMail Studio now?",
                    "BulkMail Studio",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question
                );
                if (buildChoice != DialogResult.Yes || !RunBuild())
                {
                    return;
                }
            }

            BuildTrayIcon();
            StartServer(nodeExe, entryJs);

            if (openBrowser)
            {
                Thread opener = new Thread(delegate()
                {
                    for (int i = 0; i < 30; i++)
                    {
                        if (IsPortOpen("127.0.0.1", DefaultPort))
                        {
                            OpenUrl("http://localhost:" + DefaultPort);
                            return;
                        }
                        Thread.Sleep(250);
                    }
                });
                opener.IsBackground = true;
                opener.Start();
            }

            Application.ApplicationExit += delegate { StopServer(); };
            Application.Run();
        }

        private static void BuildTrayIcon()
        {
            ContextMenu menu = new ContextMenu();

            MenuItem titleItem = new MenuItem("BulkMail Studio (Port " + DefaultPort + ")");
            titleItem.Enabled = false;
            menu.MenuItems.Add(titleItem);
            menu.MenuItems.Add("-");

            MenuItem openItem = new MenuItem("Open Web UI", delegate
            {
                OpenUrl("http://localhost:" + DefaultPort);
            });
            openItem.DefaultItem = true;
            menu.MenuItems.Add(openItem);

            menu.MenuItems.Add("Copy Mobile LAN URL", delegate
            {
                string lan = GetPrimaryLanUrl(DefaultPort);
                Clipboard.SetText(lan);
                _trayIcon.ShowBalloonTip(
                    2500,
                    "BulkMail Studio",
                    "Copied LAN URL: " + lan,
                    ToolTipIcon.Info
                );
            });

            menu.MenuItems.Add("Open Server Log", delegate
            {
                if (!File.Exists(_logPath))
                {
                    File.WriteAllText(_logPath, "");
                }
                Process.Start("notepad.exe", "\"" + _logPath + "\"");
            });

            menu.MenuItems.Add("-");
            menu.MenuItems.Add("Restart Server", delegate
            {
                StopServer();
                string nodeExe = FindNodeExecutable();
                string entryJs = Path.Combine(_appDir, "dist", "server", "index.js");
                if (nodeExe != null && File.Exists(entryJs))
                {
                    StartServer(nodeExe, entryJs);
                    _trayIcon.ShowBalloonTip(
                        2000,
                        "BulkMail Studio",
                        "Server restarted on port " + DefaultPort,
                        ToolTipIcon.Info
                    );
                }
            });

            menu.MenuItems.Add("Stop Server && Exit", delegate
            {
                StopServer();
                _trayIcon.Visible = false;
                _trayIcon.Dispose();
                Application.Exit();
            });

            _trayIcon = new NotifyIcon();
            _trayIcon.Icon = CreateEnvelopeIcon();
            _trayIcon.Text = "BulkMail Studio — Running on :" + DefaultPort;
            _trayIcon.ContextMenu = menu;
            _trayIcon.Visible = true;
            _trayIcon.DoubleClick += delegate { OpenUrl("http://localhost:" + DefaultPort); };
            _trayIcon.ShowBalloonTip(
                2500,
                "BulkMail Studio Running",
                "Right-click the tray icon to copy Mobile LAN URL or stop the service.",
                ToolTipIcon.Info
            );
        }

        private static Icon CreateEnvelopeIcon()
        {
            using (Bitmap bmp = new Bitmap(32, 32))
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                using (Brush bg = new SolidBrush(Color.FromArgb(79, 70, 229)))
                {
                    g.FillEllipse(bg, 1, 1, 30, 30);
                }
                using (Pen pen = new Pen(Color.White, 2.2f))
                {
                    g.DrawRectangle(pen, 7, 10, 18, 12);
                    g.DrawLine(pen, 7, 10, 16, 17);
                    g.DrawLine(pen, 25, 10, 16, 17);
                }
                IntPtr hIcon = bmp.GetHicon();
                return Icon.FromHandle(hIcon);
            }
        }

        private static void StartServer(string nodeExe, string entryJs)
        {
            lock (_logLock)
            {
                if (_logWriter == null)
                {
                    _logWriter = new StreamWriter(_logPath, true, Encoding.UTF8);
                    _logWriter.AutoFlush = true;
                }
                _logWriter.WriteLine("\n--- Starting BulkMail Studio at " + DateTime.Now.ToString("s") + " ---");
            }

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = nodeExe;
            psi.Arguments = "\"" + entryJs + "\"";
            psi.WorkingDirectory = _appDir;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;

            _serverProcess = new Process();
            _serverProcess.StartInfo = psi;
            _serverProcess.EnableRaisingEvents = true;
            _serverProcess.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
            {
                if (e.Data != null) WriteLog(e.Data);
            };
            _serverProcess.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
            {
                if (e.Data != null) WriteLog("[ERR] " + e.Data);
            };
            _serverProcess.Exited += delegate
            {
                if (!_stopping && _trayIcon != null)
                {
                    WriteLog("[WARN] Server exited unexpectedly.");
                    _trayIcon.ShowBalloonTip(
                        3500,
                        "BulkMail Studio Stopped",
                        "Server exited unexpectedly. Right-click to Open Server Log or Restart.",
                        ToolTipIcon.Warning
                    );
                }
            };

            _stopping = false;
            _serverProcess.Start();
            _serverProcess.BeginOutputReadLine();
            _serverProcess.BeginErrorReadLine();
        }

        private static void StopServer()
        {
            _stopping = true;
            try
            {
                if (_serverProcess != null && !_serverProcess.HasExited)
                {
                    try
                    {
                        ProcessStartInfo tk = new ProcessStartInfo("taskkill", "/T /F /PID " + _serverProcess.Id);
                        tk.UseShellExecute = false;
                        tk.CreateNoWindow = true;
                        Process p = Process.Start(tk);
                        if (p != null) p.WaitForExit(3000);
                    }
                    catch
                    {
                        _serverProcess.Kill();
                    }
                    _serverProcess.WaitForExit(2000);
                }
            }
            catch
            {
                // Ignore errors during shutdown
            }
            finally
            {
                if (_serverProcess != null)
                {
                    _serverProcess.Dispose();
                    _serverProcess = null;
                }
                lock (_logLock)
                {
                    if (_logWriter != null)
                    {
                        _logWriter.Dispose();
                        _logWriter = null;
                    }
                }
            }
        }

        private static void WriteLog(string line)
        {
            lock (_logLock)
            {
                if (_logWriter != null)
                {
                    _logWriter.WriteLine(line);
                }
            }
        }

        private static bool RunBuild()
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = "cmd.exe";
                psi.Arguments = "/c npm.cmd run build";
                psi.WorkingDirectory = _appDir;
                psi.UseShellExecute = true;
                Process p = Process.Start(psi);
                p.WaitForExit();
                return p.ExitCode == 0;
            }
            catch
            {
                return false;
            }
        }

        private static void EnsureNodeDirOnPath(string nodeExe)
        {
            string nodeDir = Path.GetDirectoryName(nodeExe);
            if (string.IsNullOrEmpty(nodeDir)) return;
            string currentPath = Environment.GetEnvironmentVariable("PATH") ?? "";
            if (currentPath.IndexOf(nodeDir, StringComparison.OrdinalIgnoreCase) < 0)
            {
                Environment.SetEnvironmentVariable("PATH", nodeDir + ";" + currentPath);
            }
        }

        private static string FindNodeExecutable()
        {
            string[] bundled = new string[]
            {
                Path.Combine(_appDir, "node", "node.exe"),
                Path.Combine(_appDir, "runtime", "node.exe")
            };
            foreach (string b in bundled)
            {
                if (File.Exists(b)) return b;
            }

            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string dir in pathEnv.Split(';'))
            {
                string trimmed = dir.Trim();
                if (string.IsNullOrEmpty(trimmed)) continue;
                string candidate = Path.Combine(trimmed, "node.exe");
                if (File.Exists(candidate)) return candidate;
            }

            string[] fallbacks = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                @"C:\Program Files\nodejs\node.exe",
                @"E:\pc\programs\node-v26.13.1-win-x64\node.exe"
            };
            foreach (string fb in fallbacks)
            {
                if (File.Exists(fb)) return fb;
            }
            string customRoot = @"E:\pc\programs";
            if (Directory.Exists(customRoot))
            {
                try
                {
                    foreach (string sub in Directory.GetDirectories(customRoot, "node*"))
                    {
                        string candidate = Path.Combine(sub, "node.exe");
                        if (File.Exists(candidate)) return candidate;
                    }
                }
                catch
                {
                    // Ignore directory scan errors
                }
            }
            return null;
        }

        private static bool IsPortOpen(string host, int port)
        {
            try
            {
                using (TcpClient client = new TcpClient())
                {
                    IAsyncResult res = client.BeginConnect(host, port, null, null);
                    bool ok = res.AsyncWaitHandle.WaitOne(TimeSpan.FromMilliseconds(350));
                    if (!ok) return false;
                    client.EndConnect(res);
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        private static void OpenUrl(string url)
        {
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch
            {
                // Ignore browser launch errors
            }
        }

        private static string GetPrimaryLanUrl(int port)
        {
            string best = "http://localhost:" + port;
            int bestScore = -1;

            foreach (NetworkInterface ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                string lower = ni.Name.ToLowerInvariant();
                if (lower.Contains("vethernet") || lower.Contains("wsl") || lower.Contains("virtualbox") ||
                    lower.Contains("vmware") || lower.Contains("docker") || lower.Contains("tailscale") ||
                    lower.Contains("loopback"))
                {
                    continue;
                }

                IPInterfaceProperties props = ni.GetIPProperties();
                foreach (UnicastIPAddressInformation ip in props.UnicastAddresses)
                {
                    if (ip.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                    string addr = ip.Address.ToString();
                    if (addr.StartsWith("127.") || addr.StartsWith("169.254.") || addr.StartsWith("192.168.56.") || addr.EndsWith(".1"))
                    {
                        continue;
                    }
                    int score = addr.StartsWith("192.168.") ? 100 : (addr.StartsWith("10.") ? 80 : 50);
                    if (score > bestScore)
                    {
                        bestScore = score;
                        best = "http://" + addr + ":" + port;
                    }
                }
            }
            return best;
        }
    }
}
