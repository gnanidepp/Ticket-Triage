import { Bar, Doughnut } from 'react-chartjs-2';
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  Tooltip,
} from 'chart.js';
import { ArrowRight } from 'lucide-react';
import type { DashboardStats, NavSection, TicketRecord } from '../types.ts';

ChartJS.register(CategoryScale, LinearScale, BarElement, ArcElement, Tooltip, Legend);

interface OverviewPageProps {
  stats: DashboardStats | null;
  loading: boolean;
  error: string | null;
  onNavigate: (section: NavSection) => void;
  onSelectTicket: (ticket: TicketRecord) => void;
}

export function OverviewPage({
  stats,
  loading,
  error,
  onNavigate,
  onSelectTicket,
}: OverviewPageProps) {
  if (loading && !stats) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-xl p-5 text-sm text-red-800">
        {error}
      </div>
    );
  }

  const summary = stats?.summary ?? {
    total_tickets: 0,
    critical_tickets: 0,
    high_tickets: 0,
    awaiting_review: 0,
    manually_corrected: 0,
    auto_approved: 0,
  };

  const categoryMap = stats?.distributions.category ?? {};
  const priorityMap = stats?.distributions.priority ?? {};

  const categoryChartData = {
    labels: Object.keys(categoryMap),
    datasets: [
      {
        label: 'Tickets',
        data: Object.values(categoryMap),
        backgroundColor: ['#1d4ed8', '#0f172a', '#2563eb', '#64748b'],
        borderRadius: 6,
      },
    ],
  };

  const priorityChartData = {
    labels: Object.keys(priorityMap),
    datasets: [
      {
        label: 'Tickets',
        data: Object.values(priorityMap),
        backgroundColor: ['#dc2626', '#d97706', '#2563eb', '#64748b'],
        borderWidth: 0,
      },
    ],
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Total Triaged Tickets</div>
          <div className="mt-2 text-3xl font-semibold text-slate-900 tabular-nums font-mono">
            {summary.total_tickets}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary.manually_corrected} human-corrected
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Critical Priority (P1)</div>
          <div className="mt-2 text-3xl font-semibold text-red-700 tabular-nums font-mono">
            {summary.critical_tickets}
          </div>
          <div className="mt-1 text-xs text-slate-500">Outages & security incidents</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">High Priority (P2)</div>
          <div className="mt-2 text-3xl font-semibold text-amber-700 tabular-nums font-mono">
            {summary.high_tickets}
          </div>
          <div className="mt-1 text-xs text-slate-500">Urgent customer blockers</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Awaiting Human Review</div>
          <div className="mt-2 text-3xl font-semibold text-blue-700 tabular-nums font-mono">
            {summary.awaiting_review}
          </div>
          <div className="mt-1 text-xs text-slate-500">Flagged or draft verification</div>
        </div>
      </div>

      {summary.total_tickets === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <h2 className="text-lg font-semibold text-slate-900">No support tickets triaged yet</h2>
          <p className="mt-2 text-sm text-slate-600 max-w-lg mx-auto">
            Submit an individual customer message or upload a CSV batch to generate AI classifications,
            priority levels, team routing, and draft replies stored in SQLite.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('triage')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors cursor-pointer"
            >
              <span>Triage First Ticket</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('security')}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Inspect Security & Evaluation
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-slate-900">Category Distribution</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('analytics')}
                  className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                >
                  Full Analytics
                </button>
              </div>
              <div className="h-60">
                <Bar
                  data={categoryChartData}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                      y: { beginAtZero: true, ticks: { precision: 0 } },
                    },
                  }}
                />
              </div>
            </section>

            <section className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-slate-900">Priority Distribution</h2>
                <span className="text-xs text-slate-500">P1 Critical → P4 Low</span>
              </div>
              <div className="h-60 flex items-center justify-center">
                <Doughnut
                  data={priorityChartData}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                      legend: { position: 'right' },
                    },
                  }}
                />
              </div>
            </section>
          </div>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Recent Ticket Activity</h2>
              <button
                type="button"
                onClick={() => onNavigate('history')}
                className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
              >
                View All History
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Ticket ID</th>
                    <th className="py-2.5 px-4">Subject</th>
                    <th className="py-2.5 px-4">Category</th>
                    <th className="py-2.5 px-4">Priority</th>
                    <th className="py-2.5 px-4">Assigned Team</th>
                    <th className="py-2.5 px-4">Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {stats?.recent_tickets.map((ticket) => (
                    <tr
                      key={ticket.ticket_id}
                      onClick={() => onSelectTicket(ticket)}
                      className="hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {ticket.ticket_id}
                      </td>
                      <td className="py-2.5 px-4 text-slate-900 font-medium max-w-xs truncate">
                        {ticket.subject}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                        {ticket.category}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-800 whitespace-nowrap">
                        {ticket.priority}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                        {ticket.team}
                      </td>
                      <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                        {ticket.requires_review ? (
                          <span className="text-amber-700 font-medium">Needs Review</span>
                        ) : (
                          <span className="text-slate-500">Draft Ready</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
