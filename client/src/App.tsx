import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  Lock,
  Mail,
  PanelLeftClose,
  PanelLeftOpen,
  PenSquare,
  Send,
  Settings2,
  Smartphone,
  Unlock,
  XCircle,
} from 'lucide-react';
import type {
  AIConfigDTO,
  CampaignDTO,
  RecipientListSummary,
  SenderDTO,
  SenderPresetInfo,
  SuppressionDTO,
  SystemStatusDTO,
  TemplateDTO,
} from '../../shared/types';
import { api, UnauthorizedError } from './api';
import { AboutView } from './components/AboutView';
import { AISettingsView } from './components/AISettingsView';
import { CampaignsView } from './components/CampaignsView';
import { ComposeView } from './components/ComposeView';
import { ListsView } from './components/ListsView';
import { SendersView } from './components/SendersView';
import { copyTextToClipboard } from './utils/clipboard';

type TabId = 'campaigns' | 'compose' | 'lists' | 'senders' | 'ai' | 'about';

export type ComposerSeed =
  | { mode: 'edit'; campaign: CampaignDTO }
  | { mode: 'clone'; campaign: CampaignDTO }
  | null;

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabId>('compose');
  const [composerSeed, setComposerSeed] = useState<ComposerSeed>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [systemStatus, setSystemStatus] = useState<SystemStatusDTO | null>(null);
  const [senders, setSenders] = useState<SenderDTO[]>([]);
  const [presets, setPresets] = useState<SenderPresetInfo[]>([]);
  const [lists, setLists] = useState<RecipientListSummary[]>([]);
  const [suppressions, setSuppressions] = useState<SuppressionDTO[]>([]);
  const [templates, setTemplates] = useState<TemplateDTO[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignDTO[]>([]);
  const [aiConfig, setAiConfig] = useState<AIConfigDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [locked, setLocked] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    type: 'success' | 'error';
  } | null>(null);

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  const liveSnapshotRef = useRef('');

  const refreshAll = useCallback(async () => {
    try {
      const [statusRes, sendersRes, presetsRes, listsRes, suppRes, tplRes, campRes, aiRes] =
        await Promise.all([
          api.getSystemStatus(),
          api.listSenders(),
          api.getPresets(),
          api.listRecipientLists(),
          api.listSuppressions(),
          api.listTemplates(),
          api.listCampaigns(),
          api.getAIConfig(),
        ]);
      liveSnapshotRef.current = JSON.stringify([statusRes, sendersRes, campRes]);
      setSystemStatus(statusRes);
      setSenders(sendersRes);
      setPresets(presetsRes);
      setLists(listsRes);
      setSuppressions(suppRes);
      setTemplates(tplRes);
      setCampaigns(campRes);
      setAiConfig(aiRes);
      setLocked(false);
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        setLocked(true);
      } else {
        console.error('Failed to refresh state', err);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const pollLiveState = useCallback(async () => {
    if (locked) return;
    try {
      const [statusRes, sendersRes, campRes] = await Promise.all([
        api.getSystemStatus(),
        api.listSenders(),
        api.listCampaigns(),
      ]);
      const nextSnap = JSON.stringify([statusRes, sendersRes, campRes]);
      if (nextSnap === liveSnapshotRef.current) {
        return;
      }
      liveSnapshotRef.current = nextSnap;
      setSystemStatus(statusRes);
      setSenders(sendersRes);
      setCampaigns(campRes);
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        setLocked(true);
      }
    }
  }, [locked]);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const auth = await api.getAuthStatus();
        if (!active) return;
        if (auth.passcodeEnabled && !auth.authenticated) {
          setLocked(true);
          setLoading(false);
          return;
        }
      } catch {
        // Proceed to normal load
      }
      if (active) await refreshAll();
    };
    void init();
    const interval = setInterval(() => {
      void pollLiveState();
    }, 4000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [refreshAll, pollLiveState]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlocking(true);
    setAuthError(null);
    try {
      await api.loginPasscode(passcodeInput);
      setPasscodeInput('');
      setLocked(false);
      setLoading(true);
      await refreshAll();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Incorrect passcode');
    } finally {
      setUnlocking(false);
    }
  };

  const handleLockApp = async () => {
    await api.logoutPasscode().catch(() => {});
    setLocked(true);
  };

  const navItems: Array<{
    id: TabId;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    {
      id: 'compose',
      label: 'Compose & Send',
      shortLabel: 'Compose',
      icon: PenSquare,
    },
    {
      id: 'campaigns',
      label: 'Campaigns',
      shortLabel: 'Campaigns',
      icon: Activity,
      badge: systemStatus?.activeCampaigns || undefined,
    },
    {
      id: 'lists',
      label: 'Email Lists (To)',
      shortLabel: 'Lists',
      icon: FileSpreadsheet,
    },
    {
      id: 'senders',
      label: 'From Accounts',
      shortLabel: 'From',
      icon: Send,
      badge: systemStatus?.enabledSenders,
    },
    {
      id: 'ai',
      label: 'AI & LAN Setup',
      shortLabel: 'AI / LAN',
      icon: Settings2,
    },
    {
      id: 'about',
      label: 'About & Guide',
      shortLabel: 'Guide',
      icon: BookOpen,
    },
  ];

  const primaryLanUrl =
    systemStatus?.lanUrls?.[0] ?? `http://localhost:${systemStatus?.port ?? 3000}`;

  const copyLanUrl = async () => {
    const ok = await copyTextToClipboard(primaryLanUrl);
    showToast(ok ? `Copied LAN URL: ${primaryLanUrl}` : `LAN URL: ${primaryLanUrl}`);
  };

  if (locked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4 text-slate-900">
        <form
          onSubmit={handleUnlock}
          className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-md"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-sm">
            <Lock className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-center text-lg font-bold text-slate-900">
            BulkMail Studio Locked
          </h1>
          <p className="mt-1 text-center text-xs text-slate-500">
            Enter your app passcode to manage senders, lists, and campaigns.
          </p>
          <input
            type="password"
            required
            autoFocus
            placeholder="Enter passcode..."
            value={passcodeInput}
            onChange={(e) => setPasscodeInput(e.target.value)}
            className="mt-4 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
          />
          {authError && (
            <p className="mt-2 text-center text-xs font-medium text-rose-600">
              {authError}
            </p>
          )}
          <button
            type="submit"
            disabled={unlocking}
            className="mt-4 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            <Unlock className="h-4 w-4" />
            {unlocking ? 'Unlocking...' : 'Unlock Studio'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-100/70 text-slate-900">
      {/* UNIFIED TOP WORKSPACE BAR */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3.5 py-2.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? 'Collapse navigation' : 'Expand navigation'}
              aria-label={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
              className="hidden h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 md:inline-flex"
            >
              {sidebarOpen ? (
                <PanelLeftClose className="h-5 w-5" />
              ) : (
                <PanelLeftOpen className="h-5 w-5" />
              )}
            </button>

            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
                <Mail className="h-4 w-4" />
              </div>
              <span className="text-sm font-extrabold tracking-tight text-slate-900">
                BulkMail Studio
              </span>
            </div>

            {/* Inline navigation when desktop sidebar is collapsed */}
            {!sidebarOpen && (
              <nav className="ml-3 hidden items-center gap-1 md:flex">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab(item.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                        active
                          ? 'bg-indigo-600 text-white shadow-sm'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {item.shortLabel}
                    </button>
                  );
                })}
              </nav>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyLanUrl}
              title="Click to copy LAN URL for mobile"
              className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 lg:inline-flex"
            >
              <Smartphone className="h-3.5 w-3.5 text-indigo-600" />
              <span className="font-mono">{primaryLanUrl}</span>
              <Copy className="h-3 w-3 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('senders')}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold transition ${
                systemStatus?.globalPaused
                  ? 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                  : (systemStatus?.enabledSenders ?? 0) === 0
                    ? 'bg-rose-100 text-rose-800 hover:bg-rose-200'
                    : 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  systemStatus?.globalPaused
                    ? 'bg-amber-600'
                    : (systemStatus?.enabledSenders ?? 0) === 0
                      ? 'bg-rose-600'
                      : 'bg-emerald-600'
                }`}
              />
              {systemStatus?.globalPaused
                ? 'Sending Paused'
                : `${systemStatus?.enabledSenders ?? 0} From Active`}
            </button>

            {systemStatus?.passcodeEnabled && (
              <button
                type="button"
                onClick={handleLockApp}
                title="Lock BulkMail Studio"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              >
                <Lock className="h-3.5 w-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setActiveTab('about')}
              title="About & User Guide"
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                activeTab === 'about'
                  ? 'border-indigo-600 bg-indigo-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Guide</span>
            </button>
          </div>
        </div>
      </header>

      {/* UNIFIED WORKSPACE BODY (Collapsible nav integrated directly in body canvas) */}
      <div className="mx-auto flex w-full max-w-7xl flex-1 gap-6 px-3.5 pb-24 pt-4 sm:px-6 sm:pt-5 md:pb-8">
        <aside
          className={`hidden shrink-0 transition-all duration-200 md:block ${
            sidebarOpen ? 'w-56 opacity-100' : '-mr-6 w-0 overflow-hidden opacity-0'
          }`}
        >
          <div className="sticky top-20 space-y-4">
            <nav className="space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition ${
                      active
                        ? 'bg-white text-indigo-700 shadow-sm ring-1 ring-slate-200/80'
                        : 'text-slate-600 hover:bg-white/60 hover:text-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          active
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-200/80 text-slate-700'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="rounded-xl bg-white/75 p-3 text-xs ring-1 ring-slate-200/70">
              <div className="font-semibold text-slate-600">Sent Today</div>
              <div className="mt-1 text-base font-bold text-slate-900">
                {systemStatus?.totalSentToday ?? 0}{' '}
                <span className="text-xs font-normal text-slate-500">
                  / {systemStatus?.totalDailyCapacity ?? 0} cap
                </span>
              </div>
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          {loading ? (
            <div className="py-16 text-center text-sm text-slate-500">
              Loading BulkMail Studio...
            </div>
          ) : (
            <>
              {activeTab === 'campaigns' && (
                <CampaignsView
                  campaigns={campaigns}
                  senders={senders}
                  systemStatus={systemStatus}
                  onRefresh={refreshAll}
                  onGoCompose={() => {
                    setComposerSeed(null);
                    setActiveTab('compose');
                  }}
                  onEditCampaign={(c) => {
                    setComposerSeed({ mode: 'edit', campaign: c });
                    setActiveTab('compose');
                  }}
                  onCloneCampaign={(c) => {
                    setComposerSeed({ mode: 'clone', campaign: c });
                    setActiveTab('compose');
                  }}
                  onToast={showToast}
                />
              )}
              {activeTab === 'compose' && (
                <ComposeView
                  lists={lists}
                  senders={senders}
                  presets={presets}
                  templates={templates}
                  aiConfig={aiConfig}
                  seed={composerSeed}
                  onClearSeed={() => setComposerSeed(null)}
                  onRefresh={refreshAll}
                  onCampaignCreated={() => {
                    setComposerSeed(null);
                    setActiveTab('campaigns');
                  }}
                  onGoSenders={() => setActiveTab('senders')}
                  onGoSettings={() => setActiveTab('ai')}
                  onToast={showToast}
                />
              )}
              {activeTab === 'lists' && (
                <ListsView
                  lists={lists}
                  suppressions={suppressions}
                  senders={senders}
                  onRefresh={refreshAll}
                  onToast={showToast}
                />
              )}
              {activeTab === 'senders' && (
                <SendersView
                  senders={senders}
                  presets={presets}
                  systemStatus={systemStatus}
                  onRefresh={refreshAll}
                  onToast={showToast}
                />
              )}
              {activeTab === 'ai' && (
                <AISettingsView
                  aiConfig={aiConfig}
                  systemStatus={systemStatus}
                  onRefresh={refreshAll}
                  onToast={showToast}
                />
              )}
              {activeTab === 'about' && (
                <AboutView
                  onGoCompose={() => setActiveTab('compose')}
                  onGoSenders={() => setActiveTab('senders')}
                  onGoLists={() => setActiveTab('lists')}
                  onGoSettings={() => setActiveTab('ai')}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* MOBILE BOTTOM TAB BAR */}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-slate-200 bg-white md:hidden">
        {navItems
          .filter((item) => item.id !== 'about')
          .map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center py-2 text-[10px] font-semibold transition ${
                active ? 'text-indigo-600' : 'text-slate-500'
              }`}
            >
              <Icon className="mb-0.5 h-5 w-5" />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* TOAST NOTIFICATION */}
      {toast && (
        <div className="fixed bottom-20 right-4 z-50 max-w-sm md:bottom-6">
          <div
            className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium shadow-lg ${
              toast.type === 'error'
                ? 'border-rose-200 bg-rose-50 text-rose-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            {toast.type === 'error' ? (
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            ) : (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            )}
            <span>{toast.message}</span>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
