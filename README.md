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
