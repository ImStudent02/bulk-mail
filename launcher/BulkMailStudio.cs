using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace BulkMailLauncher
{
    static class Program
    {
        private const int DefaultPort = 45730;
        private static int _port = DefaultPort;
        private static bool _iniOpenBrowser = true;
        private static Process _serverProcess;
        private static NotifyIcon _trayIcon;
        private static string _appDir;
        private static string _logPath;
        private static string _runtimePortPath;
        private static StreamWriter _logWriter;
        private static readonly object _logLock = new object();
        private static volatile bool _stopping = false;

        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            _appDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
            LoadIniSettings();

            if (Array.IndexOf(args, "--install-shortcuts") >= 0)
            {
                string desktopLink = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                    "BulkMail Studio.lnk"
                );
                CreateShortcut(desktopLink, Application.ExecutablePath, "", _appDir, "Launch BulkMail Studio Web App");
                CreateShortcut(GetStartupShortcutPath(), Application.ExecutablePath, "--no-browser", _appDir, "Start BulkMail Studio background server in tray");
                return;
            }
            if (Array.IndexOf(args, "--remove-shortcuts") >= 0)
            {
                string desktopLink = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                    "BulkMail Studio.lnk"
                );
                if (File.Exists(desktopLink)) File.Delete(desktopLink);
                string startupLink = GetStartupShortcutPath();
                if (File.Exists(startupLink)) File.Delete(startupLink);
                return;
            }

            bool openBrowser = _iniOpenBrowser && Array.IndexOf(args, "--no-browser") < 0;

            string dataDir = Path.Combine(_appDir, "data");
            Directory.CreateDirectory(dataDir);
            _logPath = Path.Combine(dataDir, "server.log");
            _runtimePortPath = Path.Combine(dataDir, "runtime-port.txt");

            bool createdNewMutex = false;
            using (Mutex trayMutex = new Mutex(true, "Local\\BulkMailStudio_TrayInstance", out createdNewMutex))
            {
                if (!createdNewMutex)
                {
                    int runningPort = ReadRuntimePort(_port);
                    if (openBrowser) OpenUrl("http://localhost:" + runningPort);
                    return;
                }

                if (!IsPortFreeAndBindable(_port))
                {
                    int startSearch = (_port >= 3000 && _port < 3100) ? DefaultPort : (_port + 1);
                    int freePort = FindFreePort(startSearch);
                    if (freePort < 0)
                    {
                        freePort = FindFreePort(38420);
                    }
                    if (freePort < 0)
                    {
                        if (openBrowser)
                        {
                            MessageBox.Show(
                                "Could not find an available TCP port for BulkMail Studio.",
                                "BulkMail Studio",
                                MessageBoxButtons.OK,
                                MessageBoxIcon.Error
                            );
                        }
                        return;
                    }
                    _port = freePort;
                }

                try { File.WriteAllText(_runtimePortPath, _port.ToString()); } catch { }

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
                            if (IsPortOpen("127.0.0.1", _port))
                            {
                                OpenUrl("http://localhost:" + _port);
                                return;
                            }
                            Thread.Sleep(250);
                        }
                    });
                    opener.IsBackground = true;
                    opener.Start();
                }

                Application.ApplicationExit += delegate
                {
                    StopServer();
                    try { if (File.Exists(_runtimePortPath)) File.Delete(_runtimePortPath); } catch { }
                };
                Application.Run();
                GC.KeepAlive(trayMutex);
            }
        }

        private static void LoadIniSettings()
        {
            try
            {
                string iniPath = Path.Combine(_appDir, "BulkMailStudio.ini");
                if (!File.Exists(iniPath)) return;
                foreach (string rawLine in File.ReadAllLines(iniPath))
                {
                    string line = rawLine.Trim();
                    if (line.Length == 0 || line.StartsWith("#") || line.StartsWith(";") || line.StartsWith("["))
                    {
                        continue;
                    }
                    int eq = line.IndexOf('=');
                    if (eq <= 0) continue;
                    string key = line.Substring(0, eq).Trim().ToLowerInvariant();
                    string val = line.Substring(eq + 1).Trim();
                    if (key == "port")
                    {
                        int parsed;
                        if (int.TryParse(val, out parsed) && parsed >= 1024 && parsed <= 65535)
                        {
                            _port = parsed;
                        }
                    }
                    else if (key == "openbrowser")
                    {
                        _iniOpenBrowser = !(val.Equals("false", StringComparison.OrdinalIgnoreCase) || val == "0");
                    }
                }
            }
            catch
            {
                // Ignore malformed INI settings and keep defaults
            }
        }

        private static string GetStartupShortcutPath()
        {
            string startupDir = Environment.GetFolderPath(Environment.SpecialFolder.Startup);
            return Path.Combine(startupDir, "BulkMail Studio Background.lnk");
        }

        private static void CreateShortcut(string shortcutPath, string targetPath, string arguments, string workingDir, string description)
        {
            string exeDir = Path.GetDirectoryName(shortcutPath);
            if (!string.IsNullOrEmpty(exeDir)) Directory.CreateDirectory(exeDir);
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            object shell = Activator.CreateInstance(shellType);
            object sc = shellType.InvokeMember(
                "CreateShortcut",
                System.Reflection.BindingFlags.InvokeMethod,
                null,
                shell,
                new object[] { shortcutPath }
            );
            Type scType = sc.GetType();
            scType.InvokeMember("TargetPath", System.Reflection.BindingFlags.SetProperty, null, sc, new object[] { targetPath });
            scType.InvokeMember("Arguments", System.Reflection.BindingFlags.SetProperty, null, sc, new object[] { arguments ?? "" });
            scType.InvokeMember("WorkingDirectory", System.Reflection.BindingFlags.SetProperty, null, sc, new object[] { workingDir });
            scType.InvokeMember("IconLocation", System.Reflection.BindingFlags.SetProperty, null, sc, new object[] { targetPath + ",0" });
            scType.InvokeMember("Description", System.Reflection.BindingFlags.SetProperty, null, sc, new object[] { description ?? "" });
            scType.InvokeMember("Save", System.Reflection.BindingFlags.InvokeMethod, null, sc, null);
        }

        private static void ToggleStartupShortcut(MenuItem item)
        {
            string shortcutPath = GetStartupShortcutPath();
            try
            {
                if (File.Exists(shortcutPath))
                {
                    File.Delete(shortcutPath);
                    item.Checked = false;
                    _trayIcon.ShowBalloonTip(
                        2500,
                        "BulkMail Studio",
                        "Removed auto-start shortcut from Windows Startup.",
                        ToolTipIcon.Info
                    );
                }
                else
                {
                    CreateShortcut(
                        shortcutPath,
                        Application.ExecutablePath,
                        "--no-browser",
                        _appDir,
                        "Start BulkMail Studio background server in tray"
                    );

                    item.Checked = true;
                    _trayIcon.ShowBalloonTip(
                        2500,
                        "BulkMail Studio",
                        "Added Windows Startup shortcut (starts silently in tray on login).",
                        ToolTipIcon.Info
                    );
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Could not update Startup shortcut:\n" + ex.Message,
                    "BulkMail Studio",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
            }
        }

        private static string GetAppVersion()
        {
            try
            {
                object[] attrs = Assembly.GetExecutingAssembly().GetCustomAttributes(typeof(AssemblyInformationalVersionAttribute), false);
                if (attrs.Length > 0)
                {
                    string v = ((AssemblyInformationalVersionAttribute)attrs[0]).InformationalVersion;
                    if (!string.IsNullOrWhiteSpace(v)) return v.Trim();
                }
                if (!string.IsNullOrEmpty(_appDir))
                {
                    string vFile = Path.Combine(_appDir, "version.txt");
                    if (File.Exists(vFile))
                    {
                        string v = File.ReadAllText(vFile).Trim();
                        if (!string.IsNullOrEmpty(v)) return v;
                    }
                }
            }
            catch
            {
                // Ignore version lookup failures
            }
            return "0.3.0";
        }

        private static void BuildTrayIcon()
        {
            string ver = GetAppVersion();
            ContextMenu menu = new ContextMenu();

            MenuItem titleItem = new MenuItem("BulkMail Studio v" + ver + " (Port " + _port + ")");
            titleItem.Enabled = false;
            menu.MenuItems.Add(titleItem);
            menu.MenuItems.Add("-");

            MenuItem openItem = new MenuItem("Open Web UI", delegate
            {
                OpenUrl("http://localhost:" + _port);
            });
            openItem.DefaultItem = true;
            menu.MenuItems.Add(openItem);

            menu.MenuItems.Add("Copy Mobile LAN URL", delegate
            {
                string lan = GetPrimaryLanUrl(_port);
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

            MenuItem startupItem = new MenuItem("Start on Windows Login");
            startupItem.Checked = File.Exists(GetStartupShortcutPath());
            startupItem.Click += delegate { ToggleStartupShortcut(startupItem); };
            menu.MenuItems.Add(startupItem);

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
                        "Server restarted on port " + _port,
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
            string trayTip = "BulkMail Studio v" + ver + " (:" + _port + ")";
            _trayIcon.Text = trayTip.Length > 63 ? trayTip.Substring(0, 63) : trayTip;
            _trayIcon.ContextMenu = menu;
            _trayIcon.Visible = true;
            _trayIcon.DoubleClick += delegate { OpenUrl("http://localhost:" + _port); };
            _trayIcon.ShowBalloonTip(
                2500,
                "BulkMail Studio Running",
                "Right-click the tray icon to copy Mobile LAN URL, toggle auto-start, or stop.",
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
            psi.EnvironmentVariables["PORT"] = _port.ToString();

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

        private static int ReadRuntimePort(int fallbackPort)
        {
            try
            {
                if (!string.IsNullOrEmpty(_runtimePortPath) && File.Exists(_runtimePortPath))
                {
                    int parsed;
                    if (int.TryParse(File.ReadAllText(_runtimePortPath).Trim(), out parsed) &&
                        parsed >= 1024 && parsed <= 65535 &&
                        IsPortOpen("127.0.0.1", parsed))
                    {
                        return parsed;
                    }
                }
            }
            catch
            {
                // Ignore runtime port read failures
            }
            return fallbackPort;
        }

        private static bool IsPortFreeAndBindable(int port)
        {
            if (port < 1024 || port > 49000) return false;
            if (IsPortOpen("127.0.0.1", port)) return false;

            TcpListener listener = null;
            try
            {
                listener = new TcpListener(IPAddress.Any, port);
                listener.Start();
                return true;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (listener != null)
                {
                    try { listener.Stop(); } catch { }
                }
            }
        }

        private static int FindFreePort(int startPort)
        {
            int clampedStart = Math.Max(1024, Math.Min(49000, startPort));
            for (int p = clampedStart; p <= Math.Min(49000, clampedStart + 100); p++)
            {
                if (IsPortFreeAndBindable(p)) return p;
            }
            return -1;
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
