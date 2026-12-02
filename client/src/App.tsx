import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  FileSpreadsheet,
  Mail,
  PenSquare,
  Send,
  Settings2,
  Smartphone,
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
import { api } from './api';
import { AISettingsView } from './components/AISettingsView';
import { CampaignsView } from './components/CampaignsView';
import { ComposeView } from './components/ComposeView';
import { ListsView } from './components/ListsView';
import { SendersView } from './components/SendersView';

type TabId = 'campaigns' | 'compose' | 'lists' | 'senders' | 'ai';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabId>('campaigns');
  const [systemStatus, setSystemStatus] = useState<SystemStatusDTO | null>(null);
  const [senders, setSenders] = useState<SenderDTO[]>([]);
  const [presets, setPresets] = useState<SenderPresetInfo[]>([]);
  const [lists, setLists] = useState<RecipientListSummary[]>([]);
  const [suppressions, setSuppressions] = useState<SuppressionDTO[]>([]);
  const [templates, setTemplates] = useState<TemplateDTO[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignDTO[]>([]);
  const [aiConfig, setAiConfig] = useState<AIConfigDTO | null>(null);
  const [loading, setLoading] = useState(true);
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
      setSystemStatus(statusRes);
      setSenders(sendersRes);
      setPresets(presetsRes);
      setLists(listsRes);
      setSuppressions(suppRes);
      setTemplates(tplRes);
      setCampaigns(campRes);
      setAiConfig(aiRes);
    } catch (err) {
      console.error('Failed to refresh state', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
    const interval = setInterval(() => {
      void refreshAll();
    }, 3000);
    return () => clearInterval(interval);
  }, [refreshAll]);

  const navItems: Array<{
    id: TabId;
    label: string;
    mobileLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    {
      id: 'campaigns',
      label: 'Campaigns',
      mobileLabel: 'Campaigns',
      icon: Activity,
      badge: systemStatus?.activeCampaigns || undefined,
    },
    {
      id: 'compose',
      label: 'Compose (50/50)',
      mobileLabel: 'Compose',
      icon: PenSquare,
    },
    {
      id: 'lists',
      label: 'Email Lists',
      mobileLabel: 'Lists',
      icon: FileSpreadsheet,
    },
    {
      id: 'senders',
      label: 'Sender Control Panel',
      mobileLabel: 'Senders',
      icon: Send,
      badge: systemStatus?.enabledSenders,
    },
    {
      id: 'ai',
      label: 'AI & LAN Settings',
      mobileLabel: 'AI / LAN',
      icon: Settings2,
    },
  ];

  const primaryLanUrl = systemStatus?.lanUrls?.[0];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 md:flex">
      {/* DESKTOP SIDEBAR */}
      <aside className="hidden md:flex md:w-64 md:shrink-0 md:flex-col md:border-r md:border-slate-200 md:bg-white">
        <div className="flex items-center gap-2.5 border-b border-slate-100 px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
            <Mail className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-extrabold tracking-tight text-slate-900">
              BulkMail Studio
            </div>
            <div className="text-[11px] font-medium text-slate-500">
              LAN Multi-Sender Hub
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-sm font-semibold transition ${
                  active
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] font-bold text-white">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Desktop LAN Card */}
        <div className="m-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
          <div className="flex items-center gap-1.5 font-bold text-slate-800">
            <Smartphone className="h-3.5 w-3.5 text-indigo-600" />
            Mobile LAN URL
          </div>
          <p className="mt-1 break-all font-mono text-[11px] text-indigo-700">
            {primaryLanUrl ?? `http://localhost:${systemStatus?.port ?? 3000}`}
          </p>
          <div className="mt-2 flex items-center gap-1.5 text-[11px] font-semibold">
            <span
              className={`h-2 w-2 rounded-full ${
                systemStatus?.globalPaused ? 'bg-amber-500' : 'bg-emerald-500'
              }`}
            />
            {systemStatus?.globalPaused ? 'Global Pause Active' : 'Sender Engine Ready'}
          </div>
        </div>
      </aside>

      {/* MOBILE TOP BAR */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur md:hidden">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Mail className="h-4 w-4" />
          </div>
          <span className="text-sm font-extrabold text-slate-900">BulkMail Studio</span>
        </div>
        <button
          type="button"
          onClick={() => setActiveTab('senders')}
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${
            systemStatus?.globalPaused
              ? 'bg-amber-100 text-amber-900'
              : 'bg-emerald-100 text-emerald-800'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              systemStatus?.globalPaused ? 'bg-amber-600' : 'bg-emerald-600'
            }`}
          />
          {systemStatus?.globalPaused
            ? 'Paused'
            : `${systemStatus?.enabledSenders ?? 0} Senders`}
        </button>
      </header>

      {/* MAIN CONTENT */}
      <main className="flex-1 pb-24 md:pb-8">
        <div className="mx-auto max-w-6xl p-3.5 sm:p-6">
          {loading ? (
            <div className="py-16 text-center text-sm text-slate-500">
              Loading BulkMail Studio...
            </div>
          ) : (
            <>
              {activeTab === 'campaigns' && (
                <CampaignsView
                  campaigns={campaigns}
                  systemStatus={systemStatus}
                  onRefresh={refreshAll}
                  onGoCompose={() => setActiveTab('compose')}
                  onToast={showToast}
                />
              )}
              {activeTab === 'compose' && (
                <ComposeView
                  lists={lists}
                  senders={senders}
                  templates={templates}
                  aiConfig={aiConfig}
                  onRefresh={refreshAll}
                  onCampaignCreated={() => setActiveTab('campaigns')}
                  onToast={showToast}
                />
              )}
              {activeTab === 'lists' && (
                <ListsView
                  lists={lists}
                  suppressions={suppressions}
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
            </>
          )}
        </div>
      </main>

      {/* MOBILE BOTTOM TAB BAR */}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-slate-200 bg-white md:hidden">
        {navItems.map((item) => {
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
              <span>{item.mobileLabel}</span>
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
