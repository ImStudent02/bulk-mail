using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace BulkMailInstaller
{
    public class SetupForm : Form
    {
        private readonly string _targetVersion;
        private Label _titleLbl;
        private TextBox _pathBox;
        private Button _browseBtn;
        private CheckBox _desktopChk;
        private CheckBox _startMenuChk;
        private CheckBox _startupChk;
        private CheckBox _launchChk;
        private Button _installBtn;
        private Button _cancelBtn;
        private ProgressBar _progress;
        private Label _statusLbl;

        public SetupForm()
        {
            _targetVersion = GetBundledVersion();
            Text = "BulkMail Studio v" + _targetVersion + " — Installer & Updater";
            Width = 510;
            Height = 372;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            Font = new Font("Segoe UI", 9.5f);

            _titleLbl = new Label();
            _titleLbl.Text = "BulkMail Studio v" + _targetVersion + " — Installer";
            _titleLbl.Font = new Font("Segoe UI", 12.5f, FontStyle.Bold);
            _titleLbl.ForeColor = Color.FromArgb(30, 41, 59);
            _titleLbl.SetBounds(20, 16, 455, 28);
            Controls.Add(_titleLbl);

            Label sub = new Label();
            sub.Text = "Installs or updates BulkMail Studio with bundled Node.js (preserves data\\ & settings).";
            sub.ForeColor = Color.FromArgb(71, 85, 105);
            sub.SetBounds(20, 46, 455, 20);
            Controls.Add(sub);

            Label pathLbl = new Label();
            pathLbl.Text = "Install / Update Folder:";
            pathLbl.SetBounds(20, 78, 160, 20);
            Controls.Add(pathLbl);

            string defaultDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "BulkMailStudio"
            );

            _pathBox = new TextBox();
            _pathBox.Text = defaultDir;
            _pathBox.SetBounds(20, 100, 365, 26);
            _pathBox.TextChanged += delegate { RefreshModeForTarget(); };
            Controls.Add(_pathBox);

            _browseBtn = new Button();
            _browseBtn.Text = "Browse...";
            _browseBtn.SetBounds(392, 99, 85, 27);
            _browseBtn.Click += delegate
            {
                using (FolderBrowserDialog fbd = new FolderBrowserDialog())
                {
                    fbd.SelectedPath = _pathBox.Text;
                    if (fbd.ShowDialog(this) == DialogResult.OK)
                    {
                        string chosen = fbd.SelectedPath;
                        if (!chosen.EndsWith("BulkMailStudio", StringComparison.OrdinalIgnoreCase))
                        {
                            chosen = Path.Combine(chosen, "BulkMailStudio");
                        }
                        _pathBox.Text = chosen;
                    }
                }
            };
            Controls.Add(_browseBtn);

            _desktopChk = new CheckBox();
            _desktopChk.Text = "Create Desktop shortcut (BulkMail Studio)";
            _desktopChk.Checked = true;
            _desktopChk.SetBounds(20, 138, 445, 24);
            Controls.Add(_desktopChk);

            _startMenuChk = new CheckBox();
            _startMenuChk.Text = "Create Start Menu shortcut & uninstaller link";
            _startMenuChk.Checked = true;
            _startMenuChk.SetBounds(20, 164, 445, 24);
            Controls.Add(_startMenuChk);

            _startupChk = new CheckBox();
            _startupChk.Text = "Start background tray server automatically when Windows starts";
            _startupChk.Checked = true;
            _startupChk.SetBounds(20, 190, 445, 24);
            Controls.Add(_startupChk);

            _launchChk = new CheckBox();
            _launchChk.Text = "Open BulkMail Studio after installation finishes";
            _launchChk.Checked = true;
            _launchChk.SetBounds(20, 216, 445, 24);
            Controls.Add(_launchChk);

            _progress = new ProgressBar();
            _progress.SetBounds(20, 250, 457, 18);
            _progress.Minimum = 0;
            _progress.Maximum = 100;
            Controls.Add(_progress);

            _statusLbl = new Label();
            _statusLbl.Text = "";
            _statusLbl.ForeColor = Color.FromArgb(71, 85, 105);
            _statusLbl.SetBounds(20, 273, 457, 20);
            Controls.Add(_statusLbl);

            _installBtn = new Button();
            _installBtn.Text = "Install v" + _targetVersion;
            _installBtn.BackColor = Color.FromArgb(79, 70, 229);
            _installBtn.ForeColor = Color.White;
            _installBtn.FlatStyle = FlatStyle.Flat;
            _installBtn.SetBounds(265, 299, 112, 28);
            _installBtn.Click += OnInstallClick;
            Controls.Add(_installBtn);

            _cancelBtn = new Button();
            _cancelBtn.Text = "Close";
            _cancelBtn.SetBounds(385, 299, 92, 28);
            _cancelBtn.Click += delegate { Close(); };
            Controls.Add(_cancelBtn);

            RefreshModeForTarget();
        }

        private static string GetBundledVersion()
        {
            try
            {
                object[] attrs = Assembly.GetExecutingAssembly().GetCustomAttributes(typeof(AssemblyInformationalVersionAttribute), false);
                if (attrs.Length > 0)
                {
                    string v = ((AssemblyInformationalVersionAttribute)attrs[0]).InformationalVersion;
                    if (!string.IsNullOrWhiteSpace(v)) return v.Trim();
                }
            }
            catch
            {
                // Ignore attribute reflection failure
            }
            return "0.3.0";
        }

        private static string DetectInstalledVersion(string targetDir, out bool hasExistingInstall)
        {
            hasExistingInstall = false;
            if (string.IsNullOrWhiteSpace(targetDir) || !Directory.Exists(targetDir)) return null;

            hasExistingInstall =
                File.Exists(Path.Combine(targetDir, "BulkMailStudio.exe")) ||
                Directory.Exists(Path.Combine(targetDir, "dist"));

            try
            {
                string vFile = Path.Combine(targetDir, "version.txt");
                if (File.Exists(vFile))
                {
                    string v = File.ReadAllText(vFile).Trim();
                    if (!string.IsNullOrEmpty(v))
                    {
                        hasExistingInstall = true;
                        return v;
                    }
                }
                string pkgPath = Path.Combine(targetDir, "package.json");
                if (File.Exists(pkgPath))
                {
                    string raw = File.ReadAllText(pkgPath);
                    Match m = Regex.Match(raw, "\"version\"\\s*:\\s*\"([^\"]+)\"");
                    if (m.Success)
                    {
                        hasExistingInstall = true;
                        return m.Groups[1].Value.Trim();
                    }
                }
            }
            catch
            {
                // Ignore unreadable files
            }
            return null;
        }

        private static int CompareVersions(string a, string b)
        {
            try
            {
                Version va = new Version(Regex.Replace(a ?? "0.0.0", "[^0-9.].*$", ""));
                Version vb = new Version(Regex.Replace(b ?? "0.0.0", "[^0-9.].*$", ""));
                return va.CompareTo(vb);
            }
            catch
            {
                return string.Compare(a ?? "", b ?? "", StringComparison.OrdinalIgnoreCase);
            }
        }

        private void RefreshModeForTarget()
        {
            if (!_installBtn.Enabled) return;
            string targetDir = (_pathBox.Text ?? "").Trim();
            bool hasExisting;
            string installed = DetectInstalledVersion(targetDir, out hasExisting);

            if (!hasExisting)
            {
                _titleLbl.Text = "BulkMail Studio v" + _targetVersion + " — Installer";
                _installBtn.Text = "Install v" + _targetVersion;
                _statusLbl.Text = "Ready to install v" + _targetVersion + ". Existing data\\ and uploads\\ are preserved.";
                return;
            }

            _titleLbl.Text = "BulkMail Studio v" + _targetVersion + " — Updater";
            if (string.IsNullOrEmpty(installed))
            {
                _installBtn.Text = "Update to v" + _targetVersion;
                _statusLbl.Text = "Existing installation detected — will update cleanly (data\\ preserved).";
                return;
            }

            int cmp = CompareVersions(installed, _targetVersion);
            if (cmp < 0)
            {
                _installBtn.Text = "Update to v" + _targetVersion;
                _statusLbl.Text = "Update available: v" + installed + " -> v" + _targetVersion + " (data\\ & settings preserved).";
            }
            else if (cmp == 0)
            {
                _installBtn.Text = "Reinstall v" + _targetVersion;
                _statusLbl.Text = "v" + _targetVersion + " is already installed (reinstall preserves data\\ & settings).";
            }
            else
            {
                _installBtn.Text = "Install v" + _targetVersion;
                _statusLbl.Text = "Newer v" + installed + " detected here — continuing switches to v" + _targetVersion + ".";
            }
        }

        private void OnInstallClick(object sender, EventArgs e)
        {
            string targetDir = (_pathBox.Text ?? "").Trim();
            if (string.IsNullOrEmpty(targetDir))
            {
                MessageBox.Show("Choose a valid install folder.", "Setup", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            bool mkDesktop = _desktopChk.Checked;
            bool mkStartMenu = _startMenuChk.Checked;
            bool mkStartup = _startupChk.Checked;
            bool launchAfter = _launchChk.Checked;

            _installBtn.Enabled = false;
            _browseBtn.Enabled = false;
            _pathBox.Enabled = false;
            _desktopChk.Enabled = false;
            _startMenuChk.Enabled = false;
            _startupChk.Enabled = false;
            _launchChk.Enabled = false;

            Thread worker = new Thread(delegate()
            {
                try
                {
                    RunInstall(targetDir, mkDesktop, mkStartMenu, mkStartup, launchAfter);
                }
                catch (Exception ex)
                {
                    UpdateStatus("Installation failed: " + ex.Message, 0);
                    Invoke((MethodInvoker)delegate
                    {
                        _installBtn.Enabled = true;
                        _browseBtn.Enabled = true;
                        _pathBox.Enabled = true;
                        _desktopChk.Enabled = true;
                        _startMenuChk.Enabled = true;
                        _startupChk.Enabled = true;
                        _launchChk.Enabled = true;
                        MessageBox.Show(this, ex.ToString(), "Installation Failed", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    });
                }
            });
            worker.IsBackground = true;
            worker.Start();
        }

        private void UpdateStatus(string text, int pct)
        {
            if (IsDisposed) return;
            Invoke((MethodInvoker)delegate
            {
                _statusLbl.Text = text;
                _progress.Value = Math.Max(0, Math.Min(100, pct));
            });
        }

        private void RunInstall(string targetDir, bool mkDesktop, bool mkStartMenu, bool mkStartup, bool launchAfter)
        {
            bool wasUpgrade;
            string previousVersion = DetectInstalledVersion(targetDir, out wasUpgrade);

            UpdateStatus("Stopping any previous BulkMail Studio instance...", 5);
            StopProcessesInTarget(targetDir);

            Directory.CreateDirectory(targetDir);
            string baseFull = Path.GetFullPath(targetDir).TrimEnd('\\') + "\\";

            if (wasUpgrade)
            {
                UpdateStatus("Cleaning old runtime bundles before updating to v" + _targetVersion + "...", 9);
                SafeDeleteDirectory(Path.Combine(targetDir, "dist"));
                SafeDeleteDirectory(Path.Combine(targetDir, "node_modules"));
            }

            UpdateStatus("Extracting BulkMail Studio v" + _targetVersion + " & Node.js runtime...", 12);
            using (Stream resStream = Assembly.GetExecutingAssembly().GetManifestResourceStream("BulkMailPayload.zip"))
            {
                if (resStream == null)
                {
                    throw new InvalidOperationException("Embedded BulkMailPayload.zip resource is missing.");
                }
                using (ZipArchive archive = new ZipArchive(resStream, ZipArchiveMode.Read))
                {
                    int total = Math.Max(1, archive.Entries.Count);
                    int idx = 0;
                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        idx++;
                        string relPath = entry.FullName.Replace('/', '\\').TrimStart('\\');
                        if (string.IsNullOrEmpty(relPath)) continue;

                        string destPath = Path.GetFullPath(Path.Combine(targetDir, relPath));
                        if (!destPath.StartsWith(baseFull, StringComparison.OrdinalIgnoreCase))
                        {
                            throw new InvalidOperationException("Unsafe archive entry: " + entry.FullName);
                        }

                        if (string.IsNullOrEmpty(entry.Name) || entry.FullName.EndsWith("/") || entry.FullName.EndsWith("\\"))
                        {
                            Directory.CreateDirectory(destPath);
                            continue;
                        }

                        // Preserve user config and database on upgrades, while migrating legacy Port=3000 template to 45730
                        if (relPath.Equals("BulkMailStudio.ini", StringComparison.OrdinalIgnoreCase) && File.Exists(destPath))
                        {
                            string existingIni = File.ReadAllText(destPath);
                            if (existingIni.Contains("Port=3000") && existingIni.Length < 120)
                            {
                                File.WriteAllText(destPath, existingIni.Replace("Port=3000", "Port=45730"));
                            }
                            continue;
                        }

                        Directory.CreateDirectory(Path.GetDirectoryName(destPath));
                        using (Stream inStream = entry.Open())
                        using (FileStream outStream = File.Create(destPath))
                        {
                            inStream.CopyTo(outStream);
                        }

                        if (idx % 25 == 0 || idx == total)
                        {
                            int pct = 12 + (int)((idx * 75.0) / total);
                            UpdateStatus("Extracting files (" + idx + "/" + total + ")...", pct);
                        }
                    }
                }
            }

            try
            {
                File.WriteAllText(Path.Combine(targetDir, "version.txt"), _targetVersion + Environment.NewLine);
            }
            catch
            {
                // Ignore version marker write error
            }

            UpdateStatus("Creating uninstaller & shortcuts...", 90);
            string exePath = Path.Combine(targetDir, "BulkMailStudio.exe");
            string uninstallBat = Path.Combine(targetDir, "Uninstall-BulkMailStudio.bat");
            WriteUninstallScript(uninstallBat, targetDir);

            if (mkDesktop)
            {
                string desktopLink = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                    "BulkMail Studio.lnk"
                );
                CreateShortcut(desktopLink, exePath, "", targetDir, "Open BulkMail Studio");
            }

            if (mkStartMenu)
            {
                string smDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                    "BulkMail Studio"
                );
                Directory.CreateDirectory(smDir);
                CreateShortcut(Path.Combine(smDir, "BulkMail Studio.lnk"), exePath, "", targetDir, "Open BulkMail Studio");
                CreateShortcut(Path.Combine(smDir, "Start Background Server.lnk"), exePath, "--no-browser", targetDir, "Start BulkMail Studio tray server silently");
                CreateShortcut(Path.Combine(smDir, "Configure Startup Shortcut.lnk"), Path.Combine(targetDir, "Create-Startup-Shortcut.bat"), "", targetDir, "Create Desktop and Windows Startup shortcuts");
                CreateShortcut(Path.Combine(smDir, "Uninstall BulkMail Studio.lnk"), uninstallBat, "", targetDir, "Remove BulkMail Studio");
            }

            if (mkStartup)
            {
                string startupLink = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.Startup),
                    "BulkMail Studio Background.lnk"
                );
                CreateShortcut(
                    startupLink,
                    exePath,
                    "--no-browser",
                    targetDir,
                    "Start BulkMail Studio background server in system tray"
                );
            }

            UpdateStatus(
                wasUpgrade
                    ? "Updated to v" + _targetVersion + " in " + targetDir
                    : "Installed v" + _targetVersion + " to " + targetDir,
                100
            );

            if (launchAfter && File.Exists(exePath))
            {
                ProcessStartInfo launchPsi = new ProcessStartInfo(exePath);
                launchPsi.WorkingDirectory = targetDir;
                launchPsi.UseShellExecute = true;
                Process.Start(launchPsi);
            }

            string summaryMsg;
            string summaryTitle;
            if (wasUpgrade && !string.IsNullOrEmpty(previousVersion) && previousVersion != _targetVersion)
            {
                summaryTitle = "Update Complete";
                summaryMsg =
                    "Updated BulkMail Studio from v" + previousVersion + " to v" + _targetVersion + " in:\n" + targetDir +
                    "\n\nYour data\\, uploads\\, and BulkMailStudio.ini settings were preserved.";
            }
            else if (wasUpgrade)
            {
                summaryTitle = "Update / Reinstall Complete";
                summaryMsg =
                    "BulkMail Studio v" + _targetVersion + " was updated cleanly in:\n" + targetDir +
                    "\n\nYour data\\, uploads\\, and BulkMailStudio.ini settings were preserved.";
            }
            else
            {
                summaryTitle = "Installation Complete";
                summaryMsg =
                    "BulkMail Studio v" + _targetVersion + " was installed cleanly to:\n" + targetDir +
                    (mkStartup ? "\n\nBackground auto-start shortcut added to Windows Startup." : "");
            }

            Invoke((MethodInvoker)delegate
            {
                MessageBox.Show(
                    this,
                    summaryMsg,
                    summaryTitle,
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information
                );
                Close();
            });
        }

        private static void SafeDeleteDirectory(string dirPath)
        {
            try
            {
                if (Directory.Exists(dirPath))
                {
                    Directory.Delete(dirPath, true);
                }
            }
            catch
            {
                // Best-effort cleanup of stale files before extraction
            }
        }

        private static void StopProcessesInTarget(string targetDir)
        {
            try
            {
                string escaped = targetDir.Replace("'", "''");
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = "powershell.exe";
                psi.Arguments =
                    "-NoProfile -NonInteractive -WindowStyle Hidden -Command \"" +
                    "Get-Process BulkMailStudio -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; " +
                    "Get-CimInstance Win32_Process -Filter \\\"Name='node.exe'\\\" -ErrorAction SilentlyContinue | " +
                    "Where-Object { $_.CommandLine -like '*" + escaped + "*' } | " +
                    "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }\"";
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                Process p = Process.Start(psi);
                if (p != null) p.WaitForExit(5000);
            }
            catch
            {
                // Ignore if no previous process was running
            }
        }

        private static void CreateShortcut(string shortcutPath, string targetPath, string arguments, string workingDir, string description)
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            object shell = Activator.CreateInstance(shellType);
            object sc = shellType.InvokeMember(
                "CreateShortcut",
                BindingFlags.InvokeMethod,
                null,
                shell,
                new object[] { shortcutPath }
            );
            Type scType = sc.GetType();
            scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, sc, new object[] { targetPath });
            scType.InvokeMember("Arguments", BindingFlags.SetProperty, null, sc, new object[] { arguments ?? "" });
            scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, sc, new object[] { workingDir });
            scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, sc, new object[] { targetPath + ",0" });
            scType.InvokeMember("Description", BindingFlags.SetProperty, null, sc, new object[] { description ?? "" });
            scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
        }

        private static void WriteUninstallScript(string batPath, string targetDir)
        {
            string script =
                "@echo off\r\n" +
                "setlocal\r\n" +
                "echo Removing BulkMail Studio shortcuts and files...\r\n" +
                "powershell -NoProfile -NonInteractive -Command \"" +
                "Get-Process BulkMailStudio -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; " +
                "Get-CimInstance Win32_Process -Filter \\\"Name='node.exe'\\\" -ErrorAction SilentlyContinue | " +
                "Where-Object { $_.CommandLine -like '*" + targetDir.Replace("'", "''") + "*' } | " +
                "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }\" >nul 2>&1\r\n" +
                "del /q \"%USERPROFILE%\\Desktop\\BulkMail Studio.lnk\" >nul 2>&1\r\n" +
                "del /q \"%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\BulkMail Studio Background.lnk\" >nul 2>&1\r\n" +
                "rmdir /s /q \"%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\BulkMail Studio\" >nul 2>&1\r\n" +
                "echo.\r\n" +
                "echo Shortcuts removed. Delete \"%~dp0\" manually if you also want to wipe saved data\\.\r\n" +
                "pause\r\n";
            File.WriteAllText(batPath, script);
        }
    }

    static class Program
    {
        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupForm());
        }
    }
}
