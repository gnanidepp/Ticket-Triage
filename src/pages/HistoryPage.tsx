import { useEffect, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { api } from '../services/api.ts';
import {
  CATEGORIES,
  PRIORITIES,
  SENTIMENTS,
  TEAMS,
  type TicketRecord,
} from '../types.ts';

interface HistoryPageProps {
  refreshSignal: number;
  onSelectTicket: (ticket: TicketRecord) => void;
}

export function HistoryPage({ refreshSignal, onSelectTicket }: HistoryPageProps) {
  const [tickets, setTickets] = useState<TicketRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [priority, setPriority] = useState('All');
  const [sentiment, setSentiment] = useState('All');
  const [team, setTeam] = useState('All');
  const [requiresReview, setRequiresReview] = useState('All');
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);
  const pageSize = 25;

  useEffect(() => {
    setPage(0);
  }, [search, category, priority, sentiment, team, requiresReview]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .listTickets({
        search: search || undefined,
        category,
        priority,
        sentiment,
        team,
        requires_review:
          requiresReview === 'Review Only'
            ? 'true'
            : requiresReview === 'Approved'
              ? 'false'
              : undefined,
        limit: String(pageSize),
        offset: String(page * pageSize),
      })
      .then((res) => {
        if (!active) return;
        setTickets(res.tickets);
        setTotal(res.total);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load tickets.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [search, category, priority, sentiment, team, requiresReview, page, refreshSignal]);

  const handleExportCsv = async () => {
    setExporting(true);
    setError(null);
    try {
      await api.downloadCsvAuthenticated(exportUrl, 'triaged-tickets-export.csv');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export CSV.');
    } finally {
      setExporting(false);
    }
  };

  const exportUrl = (() => {
    const params = new URLSearchParams();
    if (category !== 'All') params.set('category', category);
    if (priority !== 'All') params.set('priority', priority);
    if (sentiment !== 'All') params.set('sentiment', sentiment);
    if (team !== 'All') params.set('team', team);
    if (search.trim()) params.set('search', search.trim());
    const qs = params.toString();
    return `/api/tickets/export${qs ? `?${qs}` : ''}`;
  })();

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ticket ID, subject, or message..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{exporting ? 'Exporting...' : 'Export Safe CSV'}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          <select
            aria-label="Filter by category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
          >
            <option value="All">All Categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by priority"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
          >
            <option value="All">All Priorities</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by sentiment"
            value={sentiment}
            onChange={(e) => setSentiment(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
          >
            <option value="All">All Sentiments</option>
            {SENTIMENTS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by assigned team"
            value={team}
            onChange={(e) => setTeam(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
          >
            <option value="All">All Teams</option>
            {TEAMS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by review status"
            value={requiresReview}
            onChange={(e) => setRequiresReview(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
          >
            <option value="All">All Review States</option>
            <option value="Review Only">Requires Review</option>
            <option value="Approved">No Review Flag</option>
          </select>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-xs text-red-800">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 text-xs text-slate-500">
          <span>
            Showing <strong className="text-slate-900 tabular-nums">{tickets.length}</strong> of{' '}
            <strong className="text-slate-900 tabular-nums">{total}</strong> stored tickets
          </span>
          <span>Click any ticket row to inspect or edit classification</span>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading ticket history...</div>
        ) : tickets.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No tickets match your current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">ID</th>
                  <th className="py-2.5 px-4">Subject</th>
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4">Priority</th>
                  <th className="py-2.5 px-4">Sentiment</th>
                  <th className="py-2.5 px-4">Assigned Team</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {tickets.map((t) => (
                  <tr
                    key={t.ticket_id}
                    onClick={() => onSelectTicket(t)}
                    className="hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <td className="py-2.5 px-4 font-mono font-medium text-slate-800 whitespace-nowrap">
                      {t.ticket_id}
                    </td>
                    <td className="py-2.5 px-4 text-sm text-slate-900 font-medium max-w-xs truncate">
                      {t.subject}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">{t.category}</td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {t.priority}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">{t.sentiment}</td>
                    <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">{t.team}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      {t.manually_corrected ? (
                        <span className="text-emerald-700 font-medium">Corrected</span>
                      ) : t.requires_review ? (
                        <span className="text-amber-700 font-medium">Needs Review</span>
                      ) : (
                        <span className="text-slate-500">Auto-Triaged</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                      {new Date(t.created_at).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {total > pageSize && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-slate-200 text-xs text-slate-600">
            <span className="tabular-nums">
              Page <strong className="text-slate-900">{page + 1}</strong> of{' '}
              <strong className="text-slate-900">{Math.max(1, Math.ceil(total / pageSize))}</strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="px-3 py-1.5 font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={(page + 1) * pageSize >= total}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1.5 font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
