import { useEffect, useState, type FormEvent } from 'react';
import { Trash2 } from 'lucide-react';
import { api } from '../services/api.ts';
import type { AppSettings } from '../types.ts';

interface SettingsPageProps {
  onDataChanged: () => void;
}

export function SettingsPage({ onDataChanged }: SettingsPageProps) {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [retentionDays, setRetentionDays] = useState(90);
  const [saving, setSaving] = useState(false);
  const [purging, setPurging] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getSettings()
      .then((res) => {
        setSettings(res);
        setRetentionDays(res.data_retention_days);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load settings.'));
  }, []);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    setError(null);
    try {
      const updated = await api.updateSettings({ data_retention_days: retentionDays });
      setSettings((prev) =>
        prev ? { ...prev, data_retention_days: updated.data_retention_days } : prev,
      );
      setFeedback(`Retention policy updated to ${updated.data_retention_days} days.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update retention setting.');
    } finally {
      setSaving(false);
    }
  };

  const handlePurge = async () => {
    setPurging(true);
    setFeedback(null);
    setError(null);
    try {
      const res = await api.purgeExpired();
      setFeedback(`Retention purge completed. ${res.purged_count} expired ticket(s) removed.`);
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Purge operation failed.');
    } finally {
      setPurging(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {feedback && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-xs text-emerald-800">
          {feedback}
        </div>
      )}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-xs text-red-800">
          {error}
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Data Retention & Privacy</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Configure how long persisted support tickets remain in SQLite storage. Complete customer
            messages are omitted from error logs.
          </p>
        </div>

        <form onSubmit={handleSave} className="flex flex-col sm:flex-row sm:items-end gap-4">
          <label className="text-xs font-medium text-slate-700">
            Retention Window (Days)
            <input
              type="number"
              min={1}
              max={3650}
              value={retentionDays}
              onChange={(e) => setRetentionDays(Number(e.target.value))}
              className="mt-1 block w-44 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-900"
            />
          </label>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Policy'}
          </button>
          <button
            type="button"
            onClick={handlePurge}
            disabled={purging}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 disabled:opacity-60 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{purging ? 'Purging...' : 'Purge Expired Records'}</span>
          </button>
        </form>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">
          Runtime & Security Enforcement Limits
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="border border-slate-200 rounded-lg p-3.5">
            <div className="text-slate-500">Authentication Mode</div>
            <div className="mt-1 font-semibold text-slate-900">
              {settings?.auth_mode === 'authenticated'
                ? 'Authenticated Mode (Bearer Session Enforced)'
                : 'Local Development Mode (Unauthenticated — Not for Public Production)'}
            </div>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5">
            <div className="text-slate-500">Server-Side Gemini Model</div>
            <div className="mt-1 font-mono font-semibold text-slate-900">
              {settings?.ai_model ?? 'gemini-4-hydrogen'} ·{' '}
              {settings?.ai_configured ? 'Key Configured' : 'Key Required in Secrets'}
            </div>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5">
            <div className="text-slate-500">Ticket Validation Bounds</div>
            <div className="mt-1 font-mono text-slate-900">
              Subject ≤ {settings?.limits.MAX_SUBJECT_LENGTH ?? 200} chars · Body ≤{' '}
              {settings?.limits.MAX_BODY_LENGTH ?? 2000} chars
            </div>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5">
            <div className="text-slate-500">CSV Batch Limits</div>
            <div className="mt-1 font-mono text-slate-900">
              Max 5 MB · Max {settings?.limits.MAX_BATCH_SIZE ?? 100} rows/batch
            </div>
          </div>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
        <h2 className="text-base font-semibold text-slate-900">
          Production Deployment Security Requirements
        </h2>
        <ul className="list-disc pl-5 space-y-1.5 text-xs text-slate-600 leading-relaxed">
          <li>
            Set <span className="font-mono text-slate-800">AUTH_MODE=authenticated</span> and a
            strong <span className="font-mono text-slate-800">ADMIN_PASSCODE</span> (or enterprise
            SSO / OAuth) before exposing this dashboard outside local development.
          </li>
          <li>
            Configure <span className="font-mono text-slate-800">ALLOWED_ORIGINS</span> to your
            exact production HTTPS origin and terminate TLS via a reverse proxy.
          </li>
          <li>
            Keep <span className="font-mono text-slate-800">GEMINI_API_KEY</span> strictly in
            server-side environment secrets; never pass it to browser bundles.
          </li>
          <li>
            Restrict filesystem permissions on the SQLite database directory (
            <span className="font-mono text-slate-800">./data/tickets.db</span>) to the service
            user only.
          </li>
        </ul>
      </section>
    </div>
  );
}
