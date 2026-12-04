# BulkMail Studio (Base Version)

Free, LAN-ready bulk email sender with a Desktop & Mobile web UI, multi-sender SMTP rotation, Excel/CSV list & DOCX/MD/HTML/TXT body uploads, and a pluggable optional AI rewriter layer.

## Features
- **Desktop & Mobile Responsive Web UI**: Runs on your local machine (`0.0.0.0`) so you can manage campaigns from desktop or mobile on the same LAN.
- **50-50 Flexible Inputs**: Upload Excel (`.xlsx`, `.xls`), CSV, or TXT recipient lists—and either write your email directly OR upload `.docx`, `.html`, `.md`, or `.txt` files as the email body.
- **Sender Control Panel**: Configure multiple SMTP email accounts (Gmail App Passwords, Outlook, Brevo, Mailjet, Zoho, Custom SMTP) with daily send caps, randomized delays, connection testing, pause/resume controls, and round-robin rotation.
- **Pluggable Optional AI Layer**:
  - `None`: Plain template + `{{variable}}` personalization
  - `Spintax`: Built-in free `{Hi|Hello|Hey}` variation
  - `Ollama`: Free local LLM rewriter (keeps links, promo codes & core message intact)
  - `OpenAI-Compatible`: Plug in Groq, Google Gemini, LM Studio, or any compatible endpoint
- **SQLite Storage & Persistent Queue**: Uses Node.js built-in `node:sqlite` (zero external DB setup required).

## Requirements & Tech Stack

### For End Users (Using `BulkMailStudio-Setup.exe` / Portable ZIP)
- **OS**: Windows 10 or Windows 11 (64-bit / x64) with built-in `.NET Framework 4.x`
- **No Node.js / Terminal Required**: The installer and portable ZIP bundle `node.exe` and production dependencies
- **Browser**: Any modern desktop or mobile browser (Chrome, Edge, Firefox, Safari on LAN)
- **Email Account**: At least one SMTP sender account (e.g., Gmail App Password, Outlook, Zoho, Brevo, Mailjet, or Custom SMTP; IMAP optional for bounce/reply sync)
- **AI Rewriting (Optional)**: Only needed if enabling AI variants — works without any AI setup using `None` or built-in `Spintax`; otherwise plug in [Ollama](https://ollama.com/), an OpenAI-compatible API endpoint/key, or a local `llama-server` + `.gguf` model in `ai-models/`

### For Developers (Running or Building from Source)
- **Node.js v22.5+** (recommended **v24 / v26 LTS+**; required for built-in `node:sqlite` / `DatabaseSync`) + **npm**
- **Git** (optional, for cloning/updating)
- **Windows .NET Framework 4.x** (`C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe` + PowerShell) if compiling `BulkMailStudio.exe` or `BulkMailStudio-Setup.exe`

### Tools & Technologies Used
- **Backend**: Node.js (`node:sqlite`, `node:http`), TypeScript, Express, Multer, CORS (`tsx` for dev watch & test runner)
- **Frontend**: React 19, Vite 6, Tailwind CSS 4, Lucide React
- **Mail & Parsing**: Nodemailer (SMTP), ImapFlow (IMAP), SheetJS `xlsx` (Excel/CSV/TXT), Mammoth (`.docx`), Marked (Markdown), `sanitize-html`, `qrcode`
- **Windows Packaging**: C# WinForms tray app & self-extracting installer (`csc.exe`, `System.IO.Compression`, `WScript.Shell` COM shortcuts)

## Quick Start

```bash
npm install
npm run build
npm start
```

For development (hot reload):
```bash
npm run dev
```

Open the printed `http://localhost:3000` URL on desktop or `http://<your-lan-ip>:3000` on mobile.

## Building Windows `.exe`, Batch Launchers & Shareable Release

This Node.js + `node:sqlite` web app can run locally via a lightweight Windows system-tray `.exe` or be packaged into a **self-contained shareable installer `.exe` / portable `.zip`** that bundles `node.exe` and production dependencies (no Node.js install needed on other Windows x64 PCs).

### Prerequisites (Build Machine)
- **Node.js (x64)** (v22+ / v26+ with built-in `node:sqlite`)
- **Windows .NET Framework 4.x C# compiler** (`C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`, built into Windows 10/11)

---

### Option 1: Local Tray `.exe` & Batch Scripts (No Terminal Window)

Build the web server, React client, and tray launcher:
```bash
npm run build
npm run build:exe
```

Or double-click any of these scripts in the project root:
- **`Start-BulkMail.bat`**: Builds `dist/` and `BulkMailStudio.exe` if missing, then launches the tray app.
- **`Rebuild-BulkMail.bat`**: Stops any running `BulkMailStudio.exe`, rebuilds `dist/` and `BulkMailStudio.exe`, and restarts it.
- **`Create-Startup-Shortcut.bat`**: Creates a Desktop shortcut (`BulkMail Studio.lnk`) and a Windows Startup background shortcut (`BulkMail Studio Background.lnk` using `--no-browser`). Run `Create-Startup-Shortcut.bat remove` to remove both.
- **`BulkMailStudio.exe`** (source: `launcher/BulkMailStudio.cs`): Runs `node dist/server/index.js` silently in the Windows system tray with **Open Web UI**, **Copy Mobile LAN URL**, **Open Server Log**, **Start on Windows Login**, **Restart Server**, and **Stop Server & Exit**.

---

### Option 2: Standalone Shareable Release (`BulkMailStudio-Setup.exe` & Portable ZIP)

Run via terminal or double-click **`Build-Installer.bat`**:
```bash
npm run build:installer
```

`scripts/build-release.ps1` performs a 5-step release build without altering your dev `node_modules/`:
1. Runs `npm run build` (`dist/server` + `dist/client`).
2. Compiles `BulkMailStudio.exe` (`launcher/BulkMailStudio.cs`).
3. Stages production-only `node_modules` (`npm ci --omit=dev --ignore-scripts`) + portable `node\node.exe`.
4. Packages **`release/BulkMailStudio-Portable.zip`** (unzip anywhere and run `BulkMailStudio.exe`).
5. Compiles **`release/BulkMailStudio-Setup.exe`** (`launcher/BulkMailInstaller.cs`) with `BulkMailPayload.zip` embedded inside the `.exe`.

#### What `BulkMailStudio-Setup.exe` Does on Any Windows x64 PC
- Extracts the built app, production dependencies, and portable Node.js runtime into `%LOCALAPPDATA%\BulkMailStudio` (or a chosen folder) **without needing Administrator rights or pre-installed Node.js**.
- Preserves existing `data\` (SQLite database), `uploads\`, and customized `BulkMailStudio.ini` settings when upgrading.
- Optionally creates **Desktop**, **Start Menu** (+ `Uninstall-BulkMailStudio.bat`), and **Windows Startup background** shortcuts.

---

### Ports & INI Configuration (`BulkMailStudio.ini`)
- **Development (`npm run dev`)**: Backend runs on `3000`, Vite dev UI proxies `/api` from `5173`.
- **Production `.exe` / Installer (`BulkMailStudio.ini`)**: Defaults to **`Port=45730`** (`OpenBrowser=true`) so it does not collide with local development servers on `3000`/`8080`.
- If port `45730` is busy or blocked, `BulkMailStudio.exe` automatically selects the next bindable free port (`45730–45830`, fallback `38420–38520`) and tracks it in `data/runtime-port.txt`.

## License & Legal Notices

- **License:** Open source under the [MIT License](LICENSE). Anyone worldwide is free to use, modify, share, and distribute this software.
- **Terms & Conditions:** See [TERMS.md](TERMS.md) (LAN/auth-free notice, responsible & lawful anti-spam use, no warranty).
- **Privacy Policy:** See [PRIVACY.md](PRIVACY.md) (100% local SQLite storage, zero developer telemetry, LAN security precautions).



