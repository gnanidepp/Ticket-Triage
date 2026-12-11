import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  BarChart3,
  History,
  Inbox,
  LayoutDashboard,
  Lock,
  Plus,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import { api, setAuthToken } from './services/api.ts';
import { TicketDetailModal } from './components/TicketDetailModal.tsx';
import { AnalyticsPage } from './pages/AnalyticsPage.tsx';
import { HistoryPage } from './pages/HistoryPage.tsx';
import { OverviewPage } from './pages/OverviewPage.tsx';
import { SecurityTestingPage } from './pages/SecurityTestingPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { TriagePage } from './pages/TriagePage.tsx';
import type { DashboardStats, HealthInfo, NavSection, TicketRecord } from './types.ts';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'triage', label: 'Ticket Triage', icon: Inbox },
  { id: 'history', label: 'Ticket History', icon: History },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'security', label: 'Security & Testing', icon: ShieldCheck },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const SECTION_TITLES: Record<NavSection, string> = {
  overview: 'Operations Overview',
  triage: 'Ticket Triage',
  history: 'Ticket History',
  analytics: 'Analytics & Volume',
  security: 'Security & Evaluation',
  settings: 'System Settings',
};

export default function App() {
  const [section, setSection] = useState<NavSection>('overview');
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [authenticated, setAuthenticated] = useState(true);
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  const [dashboardStats, setDashboardStats] = useState<DashboardStats | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);

  const [sessionResults, setSessionResults] = useState<
    Array<{ ticket: TicketRecord; duplicate: boolean }>
  >([]);
  const [modalTicket, setModalTicket] = useState<TicketRecord | null>(null);
  const [modalMode, setModalMode] = useState<'view' | 'edit'>('view');

  const triggerRefresh = useCallback(() => {
    setRefreshSignal((s) => s + 1);
  }, []);

  useEffect(() => {
    api
      .health()
      .then((info) => {
        setHealth(info);
        if (info.auth_mode === 'authenticated') {
          setAuthRequired(true);
          setAuthenticated(false);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    setDashboardLoading(true);
    setDashboardError(null);
    api
      .getDashboard()
      .then((res) => {
        if (active) setDashboardStats(res);
      })
      .catch((err) => {
        if (!active) return;
        const msg = err instanceof Error ? err.message : 'Unable to load dashboard metrics.';
        if (msg.toLowerCase().includes('authentication required')) {
          setAuthRequired(true);
          setAuthenticated(false);
        } else {
          setDashboardError(msg);
        }
      })
      .finally(() => {
        if (active) setDashboardLoading(false);
      });
    return () => {
      active = false;
    };
  }, [authenticated, refreshSignal]);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await api.login(passcode);
      setAuthToken(res.token);
      setAuthenticated(true);
      setPasscode('');
      triggerRefresh();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    }
  };

  const handleTicketUpdated = (updated: TicketRecord) => {
    if (!updated?.ticket_id) return;
    setModalTicket(updated);
    setSessionResults((prev) =>
      prev
        .filter((item) => Boolean(item?.ticket?.ticket_id))
        .map((item) =>
          item.ticket.ticket_id === updated.ticket_id ? { ...item, ticket: updated } : item,
        ),
    );
    triggerRefresh();
  };

  if (authRequired && !authenticated) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <Lock className="w-5 h-5 text-blue-700" />
            <h1 className="text-lg font-semibold text-slate-900">Operator Sign-In</h1>
          </div>
          <p className="text-xs text-slate-600">
            Authenticated mode is enabled. Enter the server operator passcode to access ticket
            triage and history.
          </p>
          {authError && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-800">
              {authError}
            </div>
          )}
          <form onSubmit={handleLogin} className="space-y-3">
            <input
              type="password"
              required
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Operator passcode"
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
            <button
              type="submit"
              className="w-full py-2.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
            >
              Sign In
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col md:flex-row">
      <aside className="w-full md:w-64 bg-slate-900 text-slate-100 shrink-0 flex flex-col border-b md:border-b-0 md:border-r border-slate-800">
        <div className="px-5 py-5 border-b border-slate-800">
          <div className="text-base font-bold tracking-tight text-white whitespace-nowrap">
            Secure Ticket Triage
          </div>
          <div className="mt-1 text-xs text-slate-400">Decision-Support Workbench</div>
        </div>

        <nav className="flex md:flex-col overflow-x-auto md:overflow-visible p-3 gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="hidden md:block mt-auto p-4 border-t border-slate-800 text-xs text-slate-400 space-y-1">
          <div>
            Mode:{' '}
            <span className="text-slate-200">
              {health?.auth_mode === 'authenticated' ? 'Authenticated' : 'Local Dev'}
            </span>
          </div>
          <div>Draft-only replies · Human approval required</div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-8">
          <div className="min-w-0 flex items-center gap-2 text-sm">
            <span className="text-slate-500 whitespace-nowrap">Triage Workspace</span>
            <span className="text-slate-300" aria-hidden="true">
              /
            </span>
            <h1 className="font-semibold text-slate-900 truncate">{SECTION_TITLES[section]}</h1>
          </div>

          <button
            type="button"
            onClick={() => setSection('triage')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Triage</span>
          </button>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto">
          {section === 'overview' && (
            <OverviewPage
              stats={dashboardStats}
              loading={dashboardLoading}
              error={dashboardError}
              onNavigate={setSection}
              onSelectTicket={(ticket) => {
                setModalTicket(ticket);
                setModalMode('view');
              }}
            />
          )}

          {section === 'triage' && (
            <TriagePage
              onTicketCreated={triggerRefresh}
              recentResults={sessionResults}
              onAddResult={(entry) => {
                if (!entry?.ticket?.ticket_id) return;
                setSessionResults((prev) => {
                  const filtered = prev.filter(
                    (p) => p?.ticket?.ticket_id && p.ticket.ticket_id !== entry.ticket.ticket_id,
                  );
                  return [entry, ...filtered];
                });
              }}
              onEditTicket={(ticket) => {
                setModalTicket(ticket);
                setModalMode('edit');
              }}
              onViewTicket={(ticket) => {
                setModalTicket(ticket);
                setModalMode('view');
              }}
            />
          )}

          {section === 'history' && (
            <HistoryPage
              refreshSignal={refreshSignal}
              onSelectTicket={(ticket) => {
                setModalTicket(ticket);
                setModalMode('view');
              }}
            />
          )}

          {section === 'analytics' && <AnalyticsPage refreshSignal={refreshSignal} />}

          {section === 'security' && <SecurityTestingPage />}

          {section === 'settings' && <SettingsPage onDataChanged={triggerRefresh} />}
        </main>
      </div>

      {modalTicket && (
        <TicketDetailModal
          ticket={modalTicket}
          initialMode={modalMode}
          onClose={() => setModalTicket(null)}
          onUpdated={handleTicketUpdated}
        />
      )}
    </div>
  );
}
