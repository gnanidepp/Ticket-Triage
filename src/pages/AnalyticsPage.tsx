import { useEffect, useState } from 'react';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Filler,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js';
import { api } from '../services/api.ts';
import {
  CATEGORIES,
  PRIORITIES,
  SENTIMENTS,
  TEAMS,
  type DashboardStats,
} from '../types.ts';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  ArcElement,
  PointElement,
  LineElement,
  Filler,
  Tooltip,
  Legend,
);

interface AnalyticsPageProps {
  refreshSignal: number;
}

export function AnalyticsPage({ refreshSignal }: AnalyticsPageProps) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [category, setCategory] = useState('All');
  const [priority, setPriority] = useState('All');
  const [sentiment, setSentiment] = useState('All');
  const [team, setTeam] = useState('All');

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .getDashboard({
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        category,
        priority,
        sentiment,
        team,
      })
      .then((res) => {
        if (active) setStats(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load analytics.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [dateFrom, dateTo, category, priority, sentiment, team, refreshSignal]);

  const resetFilters = () => {
    setDateFrom('');
    setDateTo('');
    setCategory('All');
    setPriority('All');
    setSentiment('All');
    setTeam('All');
  };

  const d = stats?.distributions;

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Live Analytics Filters</h2>
            <p className="text-xs text-slate-500">
              All metrics and charts update directly from persisted SQLite records.
            </p>
          </div>
          <button
            type="button"
            onClick={resetFilters}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 cursor-pointer"
          >
            Reset Filters
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <label className="text-xs text-slate-600">
            From Date
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            />
          </label>
          <label className="text-xs text-slate-600">
            To Date
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            />
          </label>
          <label className="text-xs text-slate-600">
            Category
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            >
              <option value="All">All</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-600">
            Priority
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            >
              <option value="All">All</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-600">
            Sentiment
            <select
              value={sentiment}
              onChange={(e) => setSentiment(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            >
              <option value="All">All</option>
              {SENTIMENTS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-600">
            Assigned Team
            <select
              value={team}
              onChange={(e) => setTeam(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            >
              <option value="All">All</option>
              {TEAMS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-xs text-red-800">
          {error}
        </div>
      )}

      {loading && !stats ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">1. Ticket Volume by Category</h3>
            <div className="h-60">
              <Bar
                data={{
                  labels: Object.keys(d?.category ?? {}),
                  datasets: [
                    {
                      label: 'Tickets',
                      data: Object.values(d?.category ?? {}),
                      backgroundColor: ['#1d4ed8', '#0f172a', '#2563eb', '#64748b'],
                      borderRadius: 6,
                    },
                  ],
                }}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: { legend: { display: false } },
                  scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
                }}
              />
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">2. Ticket Volume by Priority</h3>
            <div className="h-60">
              <Bar
                data={{
                  labels: Object.keys(d?.priority ?? {}),
                  datasets: [
                    {
                      label: 'Tickets',
                      data: Object.values(d?.priority ?? {}),
                      backgroundColor: ['#dc2626', '#d97706', '#2563eb', '#64748b'],
                      borderRadius: 6,
                    },
                  ],
                }}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: { legend: { display: false } },
                  scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
                }}
              />
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">3. Sentiment Distribution</h3>
            <div className="h-60">
              <Doughnut
                data={{
                  labels: Object.keys(d?.sentiment ?? {}),
                  datasets: [
                    {
                      data: Object.values(d?.sentiment ?? {}),
                      backgroundColor: ['#16a34a', '#64748b', '#dc2626'],
                      borderWidth: 0,
                    },
                  ],
                }}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: { legend: { position: 'right' } },
                }}
              />
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">4. Tickets by Assigned Team</h3>
            <div className="h-60">
              <Bar
                data={{
                  labels: Object.keys(d?.team ?? {}),
                  datasets: [
                    {
                      label: 'Assigned',
                      data: Object.values(d?.team ?? {}),
                      backgroundColor: '#1e293b',
                      borderRadius: 6,
                    },
                  ],
                }}
                options={{
                  indexAxis: 'y',
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: { legend: { display: false } },
                  scales: { x: { beginAtZero: true, ticks: { precision: 0 } } },
                }}
              />
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">5. Ticket Processing Trends</h3>
            <div className="h-60">
              <Line
                data={{
                  labels: (stats?.trends ?? []).map((t) => t.date),
                  datasets: [
                    {
                      label: 'Triaged Tickets',
                      data: (stats?.trends ?? []).map((t) => t.count),
                      borderColor: '#1d4ed8',
                      backgroundColor: 'rgba(29, 78, 216, 0.12)',
                      fill: true,
                      tension: 0.25,
                    },
                  ],
                }}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: { legend: { display: false } },
                  scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
                }}
              />
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">6. Manual-Review Statistics</h3>
            <div className="h-60">
              <Doughnut
                data={{
                  labels: Object.keys(d?.review ?? {}),
                  datasets: [
                    {
                      data: Object.values(d?.review ?? {}),
                      backgroundColor: ['#d97706', '#16a34a', '#2563eb'],
                      borderWidth: 0,
                    },
                  ],
                }}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: { legend: { position: 'right' } },
                }}
              />
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
