import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Cpu,
  Laptop,
  Lock,
  QrCode,
  Save,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Wand2,
  Wifi,
} from 'lucide-react';
import type { AIConfigDTO, AIMode, SystemStatusDTO } from '../../../shared/types';
import { api, PreviewOutputItem } from '../api';
import { copyTextToClipboard } from '../utils/clipboard';

interface AISettingsViewProps {
  aiConfig: AIConfigDTO | null;
  systemStatus: SystemStatusDTO | null;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export const AISettingsView: React.FC<AISettingsViewProps> = ({
  aiConfig,
  systemStatus,
  onRefresh,
  onToast,
}) => {
  const [mode, setMode] = useState<AIMode>(aiConfig?.mode ?? 'none');
  const [providerName, setProviderName] = useState(
    aiConfig?.providerName ?? 'Off (Base Template)'
  );
  const [endpointUrl, setEndpointUrl] = useState(
    aiConfig?.endpointUrl ?? 'http://localhost:11434'
  );
  const [model, setModel] = useState(aiConfig?.model ?? 'llama3.2:3b');
  const [apiKey, setApiKey] = useState('');
  const [systemPrompt, setSystemPrompt] = useState(aiConfig?.systemPrompt ?? '');
  const [temperature, setTemperature] = useState(aiConfig?.temperature ?? 0.7);
  const [fallbackToTemplate, setFallbackToTemplate] = useState(
    aiConfig?.fallbackToTemplate ?? true
  );

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    models?: string[];
  } | null>(null);

  // Sandbox tester
  const [sandboxSubject, setSandboxSubject] = useState(
    'Spring Sale: 20% off for {{name|friend}}'
  );
  const [sandboxBody, setSandboxBody] = useState(
    'Hi {{name|there}},\n\nWe are excited to announce our Spring Promo! Use code SAVE20 at https://example.com before Friday.\n\nBest,\nTeam'
  );
  const [sandboxPreviews, setSandboxPreviews] = useState<PreviewOutputItem[]>([]);
  const [runningSandbox, setRunningSandbox] = useState(false);

  // QR Code & Security Passcode
  const [selectedQrUrl, setSelectedQrUrl] = useState<string>('');
  const [qrSvg, setQrSvg] = useState<string>('');
  const [newPasscode, setNewPasscode] = useState('');
  const [savingPasscode, setSavingPasscode] = useState(false);

  useEffect(() => {
    const first =
      systemStatus?.lanUrls?.[0] ||
      (systemStatus ? `http://localhost:${systemStatus.port}` : '');
    if (first && !selectedQrUrl) {
      setSelectedQrUrl(first);
    }
  }, [systemStatus, selectedQrUrl]);

  useEffect(() => {
    if (!selectedQrUrl) return;
    let active = true;
    api
      .getQrSvg(selectedQrUrl)
      .then((res) => {
        if (active) setQrSvg(res.svg);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedQrUrl]);

  const handleSavePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPasscode.trim().length < 4) {
      onToast('Passcode must be at least 4 characters.', 'error');
      return;
    }
    setSavingPasscode(true);
    try {
      await api.setPasscode(newPasscode.trim());
      setNewPasscode('');
      await onRefresh();
      onToast('App passcode enabled.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to set passcode', 'error');
    } finally {
      setSavingPasscode(false);
    }
  };

  const handleDisablePasscode = async () => {
    setSavingPasscode(true);
    try {
      await api.setPasscode(null);
      await onRefresh();
      onToast('App passcode disabled.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove passcode', 'error');
    } finally {
      setSavingPasscode(false);
    }
  };

  const hydratedRef = useRef(false);

  useEffect(() => {
    if (!aiConfig || hydratedRef.current) return;
    hydratedRef.current = true;
    setMode(aiConfig.mode);
    setProviderName(aiConfig.providerName);
    setEndpointUrl(aiConfig.endpointUrl);
    setModel(aiConfig.model);
    setSystemPrompt(aiConfig.systemPrompt);
    setTemperature(aiConfig.temperature);
    setFallbackToTemplate(aiConfig.fallbackToTemplate);
  }, [aiConfig]);

  const selectMode = (nextMode: AIMode) => {
    setMode(nextMode);
    setTestResult(null);
    if (nextMode === 'none') {
      setProviderName('Off (Base Template)');
    } else if (nextMode === 'spintax') {
      setProviderName('Built-in Spintax');
    } else if (nextMode === 'ollama') {
      setProviderName('Local Ollama');
      if (!endpointUrl || endpointUrl.includes('groq') || endpointUrl.includes('generativelanguage')) {
        setEndpointUrl('http://localhost:11434');
      }
      if (!model) setModel('llama3.2:3b');
    } else if (nextMode === 'openai_compatible') {
      setProviderName('Groq / OpenAI-Compatible');
      if (!endpointUrl || endpointUrl.includes('11434')) {
        setEndpointUrl('https://api.groq.com/openai/v1');
      }
      if (model === 'llama3.2:3b') setModel('llama-3.3-70b-versatile');
    }
  };

  const applyOpenAIPreset = (preset: 'groq' | 'gemini' | 'lmstudio') => {
    if (preset === 'groq') {
      setProviderName('Groq Free Tier');
      setEndpointUrl('https://api.groq.com/openai/v1');
      setModel('llama-3.3-70b-versatile');
    } else if (preset === 'gemini') {
      setProviderName('Google Gemini Free Tier');
      setEndpointUrl('https://generativelanguage.googleapis.com/v1beta/openai');
      setModel('gemini-2.5-flash');
    } else {
      setProviderName('LM Studio (Local)');
      setEndpointUrl('http://localhost:1234/v1');
      setModel('local-model');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.updateAIConfig({
        mode,
        providerName,
        endpointUrl,
        model,
        apiKey: apiKey.trim() || undefined,
        systemPrompt,
        temperature,
        fallbackToTemplate,
      });
      setApiKey('');
      await onRefresh();
      onToast('AI settings saved.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTestAI = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testAI({
        mode,
        providerName,
        endpointUrl,
        model,
        apiKey: apiKey.trim() || undefined,
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Test failed',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleRunSandbox = async () => {
    setRunningSandbox(true);
    try {
      await api.updateAIConfig({
        mode,
        providerName,
        endpointUrl,
        model,
        apiKey: apiKey.trim() || undefined,
        systemPrompt,
        temperature,
        fallbackToTemplate,
      });
      const res = await api.previewAI({
        subjectTemplate: sandboxSubject,
        bodyHtmlTemplate: '',
        bodyTextTemplate: sandboxBody,
        aiMode: mode,
        protectedTokens: ['SAVE20'],
        sampleVariables: { name: 'Jordan' },
        includeUnsubscribe: false,
        count: 2,
      });
      setSandboxPreviews(res.previews);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Sandbox test failed', 'error');
    } finally {
      setRunningSandbox(false);
    }
  };

  const copyText = async (val: string) => {
    const ok = await copyTextToClipboard(val);
    if (ok) {
      onToast(`Copied ${val}`);
    } else {
      onToast('Copy failed—select and copy manually.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* LAN Access & QR Card */}
      <div className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50 to-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <Smartphone className="h-5 w-5 text-indigo-600" />
                Local LAN Access (Desktop + Mobile)
              </h2>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700">
                <Laptop className="h-4 w-4" /> Port {systemStatus?.port ?? 3000}
              </span>
            </div>
            <p className="mt-0.5 text-sm text-slate-600">
              Tap a URL to preview its QR code for your phone camera, or click Copy:
            </p>

            <div className="mt-3 flex flex-wrap gap-2">
              {[
                `http://localhost:${systemStatus?.port ?? 3000}`,
                ...(systemStatus?.lanUrls ?? []),
              ].map((url) => {
                const isSelected = selectedQrUrl === url;
                return (
                  <div
                    key={url}
                    className={`inline-flex items-center overflow-hidden rounded-xl border text-xs font-semibold ${
                      isSelected
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-900'
                        : 'border-slate-200 bg-white text-slate-800'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedQrUrl(url)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 font-mono hover:bg-indigo-50/70"
                      title="Show QR code for this URL"
                    >
                      <QrCode className="h-3.5 w-3.5 text-indigo-600" />
                      {url}
                    </button>
                    <button
                      type="button"
                      onClick={() => copyText(url)}
                      title="Copy URL"
                      className="border-l border-slate-200 px-2.5 py-2 hover:bg-slate-100"
                    >
                      <Copy className="h-3.5 w-3.5 text-slate-500" />
                    </button>
                  </div>
                );
              })}
            </div>
            <p className="mt-2.5 text-xs text-slate-500">
              Tip: If your office router isolates Wi-Fi from wired LAN, install Tailscale on
              your phone and select the <code className="font-mono">100.x</code> URL above.
            </p>
          </div>

          {qrSvg && (
            <div className="flex shrink-0 flex-col items-center rounded-2xl border border-indigo-200 bg-white p-3 shadow-sm">
              <img
                src={`data:image/svg+xml;utf8,${encodeURIComponent(qrSvg)}`}
                alt={`QR code for ${selectedQrUrl}`}
                className="h-36 w-36"
              />
              <span className="mt-1.5 max-w-[160px] truncate font-mono text-[10px] font-semibold text-slate-600">
                {selectedQrUrl}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* App Passcode Security Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Lock className="h-5 w-5 text-indigo-600" />
              App Passcode Lock (Optional)
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              Protect your SMTP credentials and email lists when sharing on an office LAN or
              tunnel.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
              systemStatus?.passcodeEnabled
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {systemStatus?.passcodeEnabled ? 'Passcode Enabled' : 'No Passcode Set'}
          </span>
        </div>

        <form
          onSubmit={handleSavePasscode}
          className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center"
        >
          <input
            type="password"
            minLength={4}
            placeholder={
              systemStatus?.passcodeEnabled
                ? 'Enter new passcode to change (4+ chars)...'
                : 'Set a passcode (4+ chars)...'
            }
            value={newPasscode}
            onChange={(e) => setNewPasscode(e.target.value)}
            className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={savingPasscode || newPasscode.trim().length < 4}
            className="min-h-[40px] rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {systemStatus?.passcodeEnabled ? 'Update Passcode' : 'Enable Passcode'}
          </button>
          {systemStatus?.passcodeEnabled && (
            <button
              type="button"
              disabled={savingPasscode}
              onClick={handleDisablePasscode}
              className="min-h-[40px] rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100"
            >
              Remove Lock
            </button>
          )}
        </form>
      </div>

      {/* Pluggable AI Config */}
      <form
        onSubmit={handleSave}
        className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
      >
        <div>
          <h1 className="flex items-center gap-2 text-lg font-bold text-slate-900 sm:text-xl">
            <Sparkles className="h-5 w-5 text-indigo-600" />
            Pluggable AI Layer (Optional)
          </h1>
          <p className="mt-0.5 text-sm text-slate-600">
            Keep AI completely off, use built-in free Spintax, plug in free local Ollama,
            or connect any OpenAI-compatible API.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              id: 'none' as AIMode,
              title: 'Off (Template)',
              desc: 'Use exact base template + {{variables}}',
            },
            {
              id: 'spintax' as AIMode,
              title: 'Spintax (Free)',
              desc: 'Instant offline {Hi|Hello|Hey} variation',
            },
            {
              id: 'ollama' as AIMode,
              title: 'Local Ollama',
              desc: 'Free local AI on your PC (zero API fees)',
            },
            {
              id: 'openai_compatible' as AIMode,
              title: 'OpenAI-Compat API',
              desc: 'Groq, Gemini free tier, LM Studio, custom',
            },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => selectMode(opt.id)}
              className={`rounded-xl border p-3 text-left transition ${
                mode === opt.id
                  ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-600'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="text-sm font-bold text-slate-900">{opt.title}</div>
              <div className="mt-0.5 text-xs text-slate-600">{opt.desc}</div>
            </button>
          ))}
        </div>

        {(mode === 'ollama' || mode === 'openai_compatible') && (
          <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
            {mode === 'openai_compatible' && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-600">
                  Quick Presets:
                </span>
                <button
                  type="button"
                  onClick={() => applyOpenAIPreset('groq')}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold hover:bg-slate-100"
                >
                  Groq (Free Tier)
                </button>
                <button
                  type="button"
                  onClick={() => applyOpenAIPreset('gemini')}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold hover:bg-slate-100"
                >
                  Google Gemini (Free Tier)
                </button>
                <button
                  type="button"
                  onClick={() => applyOpenAIPreset('lmstudio')}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold hover:bg-slate-100"
                >
                  LM Studio (Local)
                </button>
              </div>
            )}

            {mode === 'ollama' && (
              <div className="flex items-start gap-2 rounded-lg bg-white p-3 text-xs text-slate-700">
                <Cpu className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
                <span>
                  Install Ollama on your PC and run{' '}
                  <code className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold">
                    ollama pull llama3.2:3b
                  </code>
                  . Runs 100% locally for \$0.
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Endpoint URL
                </label>
                <input
                  type="text"
                  value={endpointUrl}
                  onChange={(e) => setEndpointUrl(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Model Name
                </label>
                <input
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
            </div>

            {mode === 'openai_compatible' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  API Key {aiConfig?.hasApiKey ? '(Saved — leave blank to keep)' : ''}
                </label>
                <input
                  type="password"
                  placeholder={aiConfig?.hasApiKey ? '••••••••••••' : 'Paste API key...'}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Rewrite System Instructions (Keep Core Insight Unchanged)
              </label>
              <textarea
                rows={4}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-3 text-xs leading-relaxed"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={fallbackToTemplate}
                  onChange={(e) => setFallbackToTemplate(e.target.checked)}
                  className="h-4 w-4 rounded text-indigo-600"
                />
                Safely fall back to template/spintax if AI is offline or mangles a link
              </label>
              <div className="flex items-center gap-2 text-xs">
                <span className="font-semibold text-slate-700">
                  Creativity: {temperature.toFixed(1)}
                </span>
                <input
                  type="range"
                  min={0.1}
                  max={1.2}
                  step={0.1}
                  value={temperature}
                  onChange={(e) => setTemperature(Number(e.target.value))}
                />
              </div>
            </div>
          </div>
        )}

        {testResult && (
          <div
            className={`rounded-xl border p-3 text-xs ${
              testResult.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-rose-200 bg-rose-50 text-rose-900'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="h-4 w-4" />
              {testResult.message}
            </div>
            {testResult.models && testResult.models.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {testResult.models.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setModel(m)}
                    className="rounded-lg border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-semibold hover:bg-emerald-100"
                  >
                    Use: {m}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            disabled={testing}
            onClick={handleTestAI}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Wifi className="h-4 w-4" />
            {testing ? 'Testing...' : 'Test AI Connection'}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Saving...' : 'Save AI Settings'}
          </button>
        </div>
      </form>

      {/* AI Rewriter Sandbox */}
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Wand2 className="h-5 w-5 text-indigo-600" />
            Test Rewriter Sandbox
          </h2>
          <button
            type="button"
            disabled={runningSandbox}
            onClick={handleRunSandbox}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            {runningSandbox ? 'Running...' : 'Generate 2 Sample Rewrites'}
          </button>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <input
            type="text"
            value={sandboxSubject}
            onChange={(e) => setSandboxSubject(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm md:col-span-2"
          />
          <textarea
            rows={4}
            value={sandboxBody}
            onChange={(e) => setSandboxBody(e.target.value)}
            className="rounded-xl border border-slate-300 p-3 text-sm md:col-span-2"
          />
        </div>
        {sandboxPreviews.length > 0 && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {sandboxPreviews.map((p, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
              >
                <div className="flex justify-between font-bold text-slate-800">
                  <span>Sample #{idx + 1}</span>
                  <span className="text-indigo-700">{p.providerLabel}</span>
                </div>
                <div className="mt-1.5 font-semibold text-slate-900">{p.subject}</div>
                <div className="mt-1 whitespace-pre-wrap text-slate-700">{p.bodyText}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
