# Terms & Conditions (Terms of Use)

Last updated: 2026-12-04

By downloading, installing, running, or modifying **BulkMail Studio** ("the Software"), you agree to the following terms:

## 1. Open-Source License & No Warranty
BulkMail Studio is open-source software released under the [MIT License](LICENSE). It is provided **"AS IS"**, without warranty of any kind, express or implied. The authors and contributors are not liable for any damages, blocked or suspended email accounts, deliverability issues, or data loss arising from use of the Software.

## 2. Local Network (LAN) & Authentication Notice — Use Wisely
- By default on a fresh install, BulkMail Studio binds to all network interfaces (`0.0.0.0`) **without authentication enabled** so you can access it conveniently from desktop and mobile devices on the same Wi-Fi/LAN.
- **Anyone on the same local network** who reaches the server URL (`http://<your-lan-ip>:<port>`) can view loaded recipient lists, templates, ongoing campaign queues, and logs, or start, pause, and modify campaigns unless protection is enabled.
- **Your security responsibility:**
  - **Enable the built-in Passcode Lock** in the app (minimum 4 characters) before connecting on shared, office, campus, or untrusted networks.
  - **Bind to localhost only** (`HOST=127.0.0.1`) or restrict the port in your firewall if you do not need mobile/LAN access.
  - Only import data and run BulkMail Studio on machines and networks you control and trust.

## 3. Lawful Use & Anti-Spam Compliance
You are solely responsible for all emails, attachments, and campaigns sent using BulkMail Studio. You agree to:
- Send messages only to recipients with a lawful basis or prior permission/consent.
- Comply with all applicable anti-spam, electronic communications, and data-protection laws in your jurisdiction (such as CAN-SPAM, GDPR, India's DPDP Act, and local regulations).
- Provide accurate sender identity information and honor opt-out/unsubscribe requests (`Suppression List`).
- Respect rate limits, daily quotas, and Acceptable Use Policies of your SMTP/email providers.

Do **not** use BulkMail Studio for unsolicited spam, phishing, malware distribution, harassment, or fraudulent communications.

## 4. Third-Party Services & Credentials
If you connect external SMTP/IMAP email providers or external AI endpoints (`OpenAI-Compatible` APIs, remote Ollama, etc.), your use of those services is governed by their respective terms and policies.

## 5. Changes to These Terms
Project maintainers may update these Terms in future releases of the repository. Continued use of updated versions constitutes acceptance of the revised terms.
