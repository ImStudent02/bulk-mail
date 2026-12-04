# Privacy Policy

Last updated: 2026-12-04

**BulkMail Studio** is a self-hosted, local-first open-source application. This Privacy Policy explains how data is handled when you run the Software on your own machine.

## 1. Zero Developer Collection / Telemetry
- The authors of BulkMail Studio **do not collect, track, transmit, or receive** any telemetry, analytics, usage statistics, recipient lists, email contents, or credentials from your installation.
- Everything runs directly on your own computer/network.

## 2. Data Stored Locally on Your Machine
All operational data stays on disk inside your application folder:
- **`data/bulk-email.db` (SQLite database):** Recipient lists, names, email addresses, extra spreadsheet variables, email templates, campaign history/logs, suppression/unsubscribe list, sender SMTP/IMAP configurations, AI configuration, and optional Passcode Lock credentials/session secret.
- **`uploads/`:** Campaign attachment files uploaded through the UI.
- **`data/server.log` & `data/runtime-port.txt`:** Local launcher logs and active port number (created when using the Windows tray app).

API responses mask stored SMTP passwords and AI API keys (`hasPassword` / `hasApiKey` indicators) when displayed in the web UI, while keeping the credentials locally in `data/bulk-email.db` so the background worker can send emails and sync bounces.

## 3. Local Network (LAN) Access & Shared Risk
- By default, BulkMail Studio runs over **plain HTTP** on `0.0.0.0` (development default port `3000`; packaged Windows launcher default `45730`) **with no passcode set**.
- **Important:** When passcode authentication is disabled on a shared Wi-Fi or office LAN, any device on that same network can access the web UI and `/api/*` endpoints, including imported contact spreadsheets, ongoing send processes, and campaign logs.
- **Recommended precautions on shared networks:**
  1. Enable **Passcode Lock** in the app (uses an HTTP-only signed session cookie for browser access).
  2. Or set `HOST=127.0.0.1` / block inbound port access in Windows Firewall if LAN access is not needed.

## 4. When Data Leaves Your Machine
BulkMail Studio only sends data outside your computer to third-party services **that you explicitly configure**:
- **SMTP / IMAP Providers:** Recipient addresses, subjects, message bodies, attachments, and sender credentials are sent directly to your configured mail server (`nodemailer` / `imapflow`).
- **Optional External AI APIs:** If you enable `OpenAI-Compatible` rewriting or a remote `Ollama` URL, template text sent for rewriting is transmitted to that provider. Using `None`, built-in `Spintax`, or a local `Ollama` / `llama-server` model keeps rewriting entirely on your own device.

## 5. Managing & Deleting Your Data
You have full local ownership over all stored data:
- Delete individual recipients, lists, suppressions, campaigns, or senders directly in the web UI.
- Permanently erase all stored data by stopping the server and deleting the `data/` and `uploads/` folders (or running `Uninstall-BulkMailStudio.bat` and removing the installation folder).
