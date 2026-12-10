import React from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  FileSpreadsheet,
  HelpCircle,
  Lock,
  Mail,
  PenSquare,
  QrCode,
  Send,
  ShieldCheck,
  Smartphone,
  XCircle,
} from 'lucide-react';

declare const __APP_VERSION__: string | undefined;

interface AboutViewProps {
  onGoCompose: () => void;
  onGoSenders: () => void;
  onGoLists: () => void;
  onGoSettings: () => void;
}

export const AboutView: React.FC<AboutViewProps> = ({
  onGoCompose,
  onGoSenders,
  onGoLists,
  onGoSettings,
}) => {
  const steps = [
    {
      num: '1',
      title: 'Connect a "From" Email Account',
      desc: 'Go to From Accounts and add one or more sender emails (Gmail App Password, Outlook, Brevo 300/day free, Mailjet, Zoho, or Custom SMTP). Click Test to verify login and Check DNS to confirm SPF/DMARC.',
      actionLabel: 'Open From Accounts',
      onAction: onGoSenders,
      icon: Send,
    },
    {
      num: '2',
      title: 'Upload Your "To" Email List',
      desc: 'Upload an Excel (.xlsx, .xls), CSV, or TXT file—or paste addresses directly. Extra columns like Name, Company, or Coupon automatically become personalization tags such as {{name|there}}.',
      actionLabel: 'Manage Email Lists',
      onAction: onGoLists,
      icon: FileSpreadsheet,
    },
    {
      num: '3',
      title: 'Write or Upload Your Email Body',
      desc: 'In Compose & Send, either write your message directly or upload a .docx (Word), .md, .html, or .txt file. Optionally attach one or more PDFs or images below the editor.',
      actionLabel: 'Go to Compose',
      onAction: onGoCompose,
      icon: PenSquare,
    },
    {
      num: '4',
      title: 'Review Deliverability Hints, Variant Pool & Rules',
      desc: 'Check the Pre-Send Deliverability bar for typos in {{variables}} or spam triggers. Optionally pre-generate & approve multiple body variants (using local llama.cpp or manual edits) to send randomly with zero live AI fees, or set a Duplicate Cooldown / Schedule.',
      actionLabel: null,
      onAction: undefined,
      icon: ShieldCheck,
    },
    {
      num: '5',
      title: 'Send 1 Test Email First, Then Launch',
      desc: 'Always send a test email to yourself first to inspect formatting and attachments. After launching, monitor live progress in Campaigns—you can Pause, Edit, Resume, Sync Bounces, Copy Logs, or Export CSV anytime.',
      actionLabel: null,
      onAction: undefined,
      icon: Mail,
    },
  ];

  return (
    <div className="space-y-5">
      {/* Hero Banner */}
      <section className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50 via-white to-slate-50 p-5 shadow-sm sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-3 py-1 text-xs font-bold text-indigo-800">
                <BookOpen className="h-3.5 w-3.5" />
                User Guide &amp; Best Practices
              </span>
              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600">
                v{typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.3.0'}
              </span>
            </div>
            <h1 className="mt-2.5 text-xl font-extrabold text-slate-900 sm:text-2xl">
              About BulkMail Studio
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-slate-600">
              A free, local-first bulk email hub running on your PC & LAN. Send
              personalized announcements and promotions from one or multiple email
              accounts with safe pacing, Excel/DOCX uploads, attachments, and optional
              variation tools.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onGoSenders}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Send className="h-3.5 w-3.5 text-indigo-600" /> Add From Email
            </button>
            <button
              type="button"
              onClick={onGoCompose}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              <PenSquare className="h-3.5 w-3.5" /> Start Campaign
            </button>
          </div>
        </div>
      </section>

      {/* Step-by-Step Workflow */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h2 className="text-base font-bold text-slate-900 sm:text-lg">
          How to Use (5 Simple Steps)
        </h2>
        <div className="mt-4 space-y-3">
          {steps.map((step) => {
            const Icon = step.icon;
            return (
              <div
                key={step.num}
                className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="flex items-start gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-xs font-extrabold text-white">
                    {step.num}
                  </div>
                  <div>
                    <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                      <Icon className="h-4 w-4 text-indigo-600" />
                      {step.title}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 sm:text-sm">
                      {step.desc}
                    </p>
                  </div>
                </div>
                {step.actionLabel && step.onAction && (
                  <button
                    type="button"
                    onClick={step.onAction}
                    className="shrink-0 self-start rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    {step.actionLabel}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* What's Needed vs Optional */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <HelpCircle className="h-5 w-5 text-indigo-600" />
            What You Need vs. Optional
          </h2>
          <div className="mt-3 space-y-3 text-xs sm:text-sm">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
              <div className="font-bold text-emerald-950">Required to Send</div>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-emerald-900">
                <li>
                  <strong>At least 1 From Account:</strong> For Gmail, turn on 2-Step
                  Verification and create a 16-character <strong>App Password</strong>{' '}
                  (regular login passwords won&apos;t work).
                </li>
                <li>
                  <strong>A clean To List:</strong> Excel, CSV, TXT, or pasted emails.
                </li>
                <li>
                  <strong>Subject & Message Body:</strong> Written in the editor or
                  uploaded from `.docx` / `.md` / `.html` / `.txt`.
                </li>
              </ul>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="font-bold text-slate-900">100% Optional</div>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-slate-700">
                <li>
                  <strong>AI Rewriter &amp; Variant Pool:</strong> Off by default—templates, `{'{{variables}}'}`,
                  and built-in Spintax (`{'{Hi|Hello}'}`) work with zero AI setup. Or pre-generate
                  a pool of approved body variations using a local GGUF model (`ai-models/` via
                  `llama.cpp`) once before launch, then send randomly at full speed.
                </li>
                <li>
                  <strong>Attachments, Scheduling & Send Windows:</strong> Use only when
                  needed.
                </li>
                <li>
                  <strong>IMAP Bounce Sync & App Passcode:</strong> Helpful for ongoing
                  hygiene and shared-LAN security.
                </li>
              </ul>
            </div>
          </div>
        </section>

        {/* Do's and Don'ts */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <AlertTriangle className="h-5 w-5 text-amber-600" />
            Do&apos;s & Don&apos;ts (Avoid Spam Folders)
          </h2>
          <div className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
              <div className="flex items-center gap-1.5 font-bold text-emerald-900">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" /> DO
              </div>
              <ul className="mt-2 space-y-1.5 text-emerald-950">
                <li>• Start new accounts with <strong>Gradual Warmup</strong> (10–25/day).</li>
                <li>• Keep a <strong>15–45s random delay</strong> between sends.</li>
                <li>• Keep the <strong>Unsubscribe footer</strong> enabled.</li>
                <li>• Test 1 email to yourself before sending to a full list.</li>
                <li>• Use <strong>Duplicate Cooldown</strong> so contacts aren&apos;t double-emailed.</li>
                <li>• Run <strong>Sync Bounces</strong> so invalid emails are auto-blocked.</li>
              </ul>
            </div>

            <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3">
              <div className="flex items-center gap-1.5 font-bold text-rose-900">
                <XCircle className="h-4 w-4 text-rose-600" /> DON&apos;T
              </div>
              <ul className="mt-2 space-y-1.5 text-rose-950">
                <li>• Don&apos;t blast hundreds of promos from a fresh personal Gmail.</li>
                <li>• Don&apos;t use ALL CAPS subjects or phrases like &quot;100% FREE!!!&quot;.</li>
                <li>• Don&apos;t use link shorteners (`bit.ly`, `tinyurl.com`).</li>
                <li>• Don&apos;t attach `.zip`, `.exe`, or huge files (&gt; 5–10 MB).</li>
                <li>• Don&apos;t keep emailing addresses that bounced or opted out.</li>
              </ul>
            </div>
          </div>
        </section>
      </div>

      {/* Running in Background & Mobile LAN Tips */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
          <Smartphone className="h-5 w-5 text-indigo-600" />
          Background App, Mobile Phone Access & Security
        </h2>
        <div className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-3 sm:text-sm">
          <div className="rounded-xl bg-slate-50 p-3.5">
            <div className="font-bold text-slate-900">Windows Tray Launcher</div>
            <p className="mt-1 text-xs text-slate-600">
              Double-click <strong>BulkMailStudio.exe</strong> in the project folder to
              run silently in the background. Right-click the envelope icon near your
              Windows clock to open the UI, copy the LAN URL, view logs, or stop the
              service.
            </p>
          </div>
          <div className="rounded-xl bg-slate-50 p-3.5">
            <div className="flex items-center gap-1.5 font-bold text-slate-900">
              <QrCode className="h-4 w-4 text-indigo-600" /> Phone Access via QR
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Open <strong>AI &amp; LAN Setup</strong> and scan the QR code with your
              phone on the same Wi-Fi (`192.168.1.x`). If office Wi-Fi blocks local PC
              connections, use Tailscale (`100.x`) on both devices.
            </p>
          </div>
          <div className="rounded-xl bg-slate-50 p-3.5">
            <div className="flex items-center gap-1.5 font-bold text-slate-900">
              <Lock className="h-4 w-4 text-indigo-600" /> Shared Network Lock
            </div>
            <p className="mt-1 text-xs text-slate-600">
              If other people share your Wi-Fi or LAN, set an{' '}
              <strong>App Passcode</strong> in <strong>AI &amp; LAN Setup</strong> so
              only you can view sender passwords and recipient lists.
            </p>
            <button
              type="button"
              onClick={onGoSettings}
              className="mt-2 text-xs font-semibold text-indigo-700 hover:underline"
            >
              Open AI &amp; LAN Setup →
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
