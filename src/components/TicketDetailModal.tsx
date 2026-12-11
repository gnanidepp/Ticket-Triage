import { useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, History, ShieldAlert, X } from 'lucide-react';
import { api } from '../services/api.ts';
import {
  CATEGORIES,
  CATEGORY_TEAM_MAP,
  PRIORITIES,
  SENTIMENTS,
  TEAMS,
  type Category,
  type Priority,
  type Sentiment,
  type Team,
  type TicketAuditEntry,
  type TicketRecord,
} from '../types.ts';

interface TicketDetailModalProps {
  ticket: TicketRecord;
  initialMode?: 'view' | 'edit';
  onClose: () => void;
  onUpdated: (updated: TicketRecord) => void;
}

export function TicketDetailModal({
  ticket,
  initialMode = 'view',
  onClose,
  onUpdated,
}: TicketDetailModalProps) {
  const [editing, setEditing] = useState(initialMode === 'edit');
  const [category, setCategory] = useState<Category>(ticket.category);
  const [priority, setPriority] = useState<Priority>(ticket.priority);
  const [sentiment, setSentiment] = useState<Sentiment>(ticket.sentiment);
  const [team, setTeam] = useState<Team>(ticket.team);
  const [reply, setReply] = useState(ticket.reply);
  const [requiresReview, setRequiresReview] = useState(ticket.requires_review);
  const [reviewReason, setReviewReason] = useState(ticket.review_reason ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [auditEntries, setAuditEntries] = useState<TicketAuditEntry[]>([]);

  useEffect(() => {
    let active = true;
    api
      .getTicketAuditLog(ticket.ticket_id)
      .then((res) => {
        if (active) setAuditEntries(res.entries);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [ticket.ticket_id, ticket.updated_at]);

  const handleCategoryChange = (nextCategory: Category) => {
    setCategory(nextCategory);
    setTeam(CATEGORY_TEAM_MAP[nextCategory]);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await api.updateTicket(ticket.ticket_id, {
        category,
        priority,
        sentiment,
        team,
        reply,
        requires_review: requiresReview,
        review_reason: reviewReason.trim() ? reviewReason.trim() : null,
      });
      onUpdated(res.ticket);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save classification update.');
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(reply);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ticket-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 sticky top-0 bg-white">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span className="font-mono font-semibold text-slate-800">{ticket.ticket_id}</span>
              <span aria-hidden="true">·</span>
              <span>Created {new Date(ticket.created_at).toLocaleString()}</span>
            </div>
            <h2 id="ticket-modal-title" className="text-lg font-semibold text-slate-900 truncate mt-0.5">
              {ticket.subject}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close ticket details"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          <div>
            <h3 className="text-xs font-semibold text-slate-500 mb-2">Customer Message (Untrusted Plain Text)</h3>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-sm text-slate-800 whitespace-pre-wrap break-words leading-relaxed">
              {ticket.body}
            </div>
          </div>

          {ticket.security_flags.length > 0 && (
            <div className="flex items-start gap-2.5 bg-amber-50 border border-amber-200 rounded-lg p-3.5 text-xs text-amber-900">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Security Telemetry Flags</div>
                <div className="mt-0.5 text-amber-800">
                  Detected patterns: {ticket.security_flags.join(', ')}
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-800">
              {error}
            </div>
          )}

          {!editing ? (
            <div className="space-y-5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-y border-slate-200">
                <div>
                  <div className="text-xs text-slate-500">Category</div>
                  <div className="mt-1 text-sm font-semibold text-slate-900">{ticket.category}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Priority</div>
                  <div className="mt-1 text-sm font-semibold text-slate-900">{ticket.priority}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Sentiment</div>
                  <div className="mt-1 text-sm font-semibold text-slate-900">{ticket.sentiment}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Assigned Team</div>
                  <div className="mt-1 text-sm font-semibold text-slate-900">{ticket.team}</div>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-500">
                    Suggested Draft Reply (Human Approval Required)
                  </span>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'Copied' : 'Copy Reply'}</span>
                  </button>
                </div>
                <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap break-words bg-white border border-slate-200 rounded-lg p-4">
                  {ticket.reply}
                </p>
              </div>

              <div className="flex items-center justify-between pt-2">
                <div className="text-xs text-slate-500">
                  {ticket.requires_review ? (
                    <span className="text-amber-700 font-medium">
                      Requires Review: {ticket.review_reason || 'Pending specialist check'}
                    </span>
                  ) : (
                    <span>Review Status: Ready for agent approval</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Edit Classification
                </button>
              </div>

              {auditEntries.length > 0 && (
                <div className="pt-4 border-t border-slate-200">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-2">
                    <History className="w-3.5 h-3.5 text-slate-500" />
                    <span>Human Correction Audit Log ({auditEntries.length})</span>
                  </div>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {auditEntries.map((entry) => (
                      <div
                        key={entry.id}
                        className="text-xs bg-slate-50 border border-slate-200 rounded-md px-3 py-1.5 flex flex-wrap items-center justify-between gap-2"
                      >
                        <span className="text-slate-800">
                          <span className="font-mono font-semibold">{entry.field_name}</span>:{' '}
                          <span className="text-slate-500">{entry.old_value || '(empty)'}</span> →{' '}
                          <span className="font-medium text-slate-900">{entry.new_value || '(empty)'}</span>
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {new Date(entry.changed_at).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleSave} className="space-y-4 border-t border-slate-200 pt-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block text-xs font-medium text-slate-700">
                  Category
                  <select
                    value={category}
                    onChange={(e) => handleCategoryChange(e.target.value as Category)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-xs font-medium text-slate-700">
                  Priority
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as Priority)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-xs font-medium text-slate-700">
                  Sentiment
                  <select
                    value={sentiment}
                    onChange={(e) => setSentiment(e.target.value as Sentiment)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    {SENTIMENTS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-xs font-medium text-slate-700">
                  Assigned Team
                  <select
                    value={team}
                    onChange={(e) => setTeam(e.target.value as Team)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    {TEAMS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block text-xs font-medium text-slate-700">
                Draft Reply (Plain Text)
                <textarea
                  rows={4}
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  maxLength={1500}
                  required
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </label>

              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requiresReview}
                    onChange={(e) => setRequiresReview(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>Requires Manual Review</span>
                </label>
                <input
                  type="text"
                  placeholder="Optional review reason"
                  value={reviewReason}
                  onChange={(e) => setReviewReason(e.target.value)}
                  maxLength={300}
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Correction'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
