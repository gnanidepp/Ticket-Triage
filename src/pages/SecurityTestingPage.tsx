import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Play, ShieldCheck, XCircle } from 'lucide-react';
import { api } from '../services/api.ts';
import type {
  EvaluationRunSummary,
  EvaluationTicketItem,
  SecurityRunSummary,
  SecurityTestDefinition,
} from '../types.ts';

export function SecurityTestingPage() {
  const [activeTab, setActiveTab] = useState<'security' | 'evaluation'>('security');

  // Security suite state
  const [tests, setTests] = useState<SecurityTestDefinition[]>([]);
  const [securityRun, setSecurityRun] = useState<{
    summary: SecurityRunSummary;
    created_at: string;
  } | null>(null);
  const [runningSecurity, setRunningSecurity] = useState(false);
  const [securityError, setSecurityError] = useState<string | null>(null);

  // Evaluation state
  const [evalDataset, setEvalDataset] = useState<EvaluationTicketItem[]>([]);
  const [evalRun, setEvalRun] = useState<{
    summary: EvaluationRunSummary;
    created_at: string;
  } | null>(null);
  const [runningEval, setRunningEval] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getSecurityTests()
      .then((res) => {
        setTests(res.tests);
        setSecurityRun(res.latest_run);
      })
      .catch(() => {});

    api
      .getEvaluationDataset()
      .then((res) => setEvalDataset(res.tickets))
      .catch(() => {});

    api
      .getLatestEvaluation()
      .then((res) => setEvalRun(res.latest_run))
      .catch(() => {});
  }, []);

  const handleRunSecurity = async (mode: 'deterministic' | 'live' = 'deterministic') => {
    setRunningSecurity(true);
    setSecurityError(null);
    try {
      const res = await api.runSecurityTests(mode);
      setSecurityRun(res);
    } catch (err) {
      setSecurityError(err instanceof Error ? err.message : 'Failed to run security tests.');
    } finally {
      setRunningSecurity(false);
    }
  };

  const handleRunEvaluation = async () => {
    setRunningEval(true);
    setEvalError(null);
    try {
      const res = await api.runEvaluation(20);
      setEvalRun(res);
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Failed to run accuracy evaluation.');
    } finally {
      setRunningEval(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setActiveTab('security')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'security'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Adversarial Security Suite ({tests.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('evaluation')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'evaluation'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Accuracy Evaluation ({evalDataset.length})
          </button>
        </div>

        <div className="text-xs text-slate-500">
          Dataset Separation: 40 Sample Tickets · 20 Evaluation Tickets · Production SQLite History
        </div>
      </div>

      {activeTab === 'security' ? (
        <div className="space-y-5">
          <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Automated Adversarial & Prompt-Injection Defense Suite
              </h2>
              <p className="text-xs text-slate-600 mt-1 max-w-2xl">
                Verify all {tests.length} adversarial defenses deterministically using 0 Gemini API
                calls, or optionally run end-to-end live AI instruction-boundary probes.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => handleRunSecurity('deterministic')}
                disabled={runningSecurity}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {runningSecurity ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Running Probes...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    <span>Run Guardrail Checks (0 Quota)</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => handleRunSecurity('live')}
                disabled={runningSecurity}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Run Live AI Probes (Uses Quota)</span>
              </button>
            </div>
          </section>

          {securityError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-xs text-red-800">
              {securityError}
            </div>
          )}

          {securityRun && (
            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
                <div className="flex items-center gap-6">
                  <div>
                    <div className="text-xs text-slate-500">Tests Passed</div>
                    <div className="text-2xl font-semibold font-mono tabular-nums text-emerald-700">
                      {securityRun.summary.passed} / {securityRun.summary.total}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Pass Rate</div>
                    <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
                      {securityRun.summary.pass_rate}%
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Mode</div>
                    <div className="text-sm font-semibold text-slate-900 mt-1.5">
                      {securityRun.summary.mode === 'live' ? 'Live AI Probes' : 'Deterministic (0 Quota)'}
                    </div>
                  </div>
                </div>
                <div className="text-xs text-slate-500">
                  Last Executed: {new Date(securityRun.created_at).toLocaleString()}
                </div>
              </div>

              <div className="divide-y divide-slate-100">
                {securityRun.summary.results.map((r) => (
                  <div key={r.id} className="py-3 flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono font-semibold text-slate-700">{r.id}</span>
                        <span aria-hidden="true">·</span>
                        <span>{r.attack_type}</span>
                        {r.requires_review && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-700 font-medium">Flagged for Review</span>
                          </>
                        )}
                      </div>
                      <div className="text-sm font-semibold text-slate-900 mt-0.5">{r.name}</div>
                      <div className="text-xs text-slate-600 mt-0.5">{r.details}</div>
                    </div>
                    <div className="shrink-0 flex items-center gap-1.5 text-xs font-semibold">
                      {r.passed ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700">
                          <CheckCircle2 className="w-4 h-4" />
                          <span>PASS</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-red-700">
                          <XCircle className="w-4 h-4" />
                          <span>FAIL</span>
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <p className="text-xs text-slate-500 pt-2 border-t border-slate-100">
                {securityRun.summary.disclaimer}
              </p>
            </section>
          )}

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 text-xs font-semibold text-slate-700">
              Configured Adversarial Test Cases ({tests.length})
            </div>
            <div className="divide-y divide-slate-100">
              {tests.map((t) => (
                <div key={t.id} className="px-5 py-3 text-xs">
                  <div className="flex items-center gap-2 text-slate-500">
                    <span className="font-mono font-semibold text-slate-800">{t.id}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t.attack_type}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t.mode}</span>
                  </div>
                  <div className="text-sm font-medium text-slate-900 mt-0.5">{t.name}</div>
                  <div className="text-slate-600 mt-0.5">{t.description}</div>
                  <div className="mt-1.5 font-mono text-[11px] bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 text-slate-700 break-all">
                    {t.payload_preview}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : (
        <div className="space-y-5">
          <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Ground-Truth Classification Accuracy Evaluation
              </h2>
              <p className="text-xs text-slate-600 mt-1 max-w-2xl">
                Compares live Gemini predictions against 20 manually labeled ground-truth tickets
                using <span className="font-mono">Accuracy = (Correct / Total) × 100</span>. Never
                fabricated or cached from AI outputs.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRunEvaluation}
              disabled={runningEval}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {runningEval ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Evaluating 20 Tickets...</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" />
                  <span>Run Live Accuracy Evaluation</span>
                </>
              )}
            </button>
          </section>

          {evalError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-xs text-red-800">
              {evalError}
            </div>
          )}

          {evalRun ? (
            <section className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Category Accuracy</div>
                  <div className="mt-1.5 text-3xl font-semibold font-mono tabular-nums text-slate-900">
                    {evalRun.summary.metrics.category_accuracy}%
                  </div>
                  <div className="mt-1 text-xs text-slate-500 tabular-nums">
                    {evalRun.summary.counts.category_correct} / {evalRun.summary.total_evaluated} correct
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Priority Accuracy</div>
                  <div className="mt-1.5 text-3xl font-semibold font-mono tabular-nums text-slate-900">
                    {evalRun.summary.metrics.priority_accuracy}%
                  </div>
                  <div className="mt-1 text-xs text-slate-500 tabular-nums">
                    {evalRun.summary.counts.priority_correct} / {evalRun.summary.total_evaluated} correct
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Sentiment Accuracy</div>
                  <div className="mt-1.5 text-3xl font-semibold font-mono tabular-nums text-slate-900">
                    {evalRun.summary.metrics.sentiment_accuracy}%
                  </div>
                  <div className="mt-1 text-xs text-slate-500 tabular-nums">
                    {evalRun.summary.counts.sentiment_correct} / {evalRun.summary.total_evaluated} correct
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Team-Routing Accuracy</div>
                  <div className="mt-1.5 text-3xl font-semibold font-mono tabular-nums text-slate-900">
                    {evalRun.summary.metrics.team_accuracy}%
                  </div>
                  <div className="mt-1 text-xs text-slate-500 tabular-nums">
                    {evalRun.summary.counts.team_correct} / {evalRun.summary.total_evaluated} correct
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200 text-xs text-slate-600">
                  <span className="font-semibold text-slate-900">Per-Ticket Prediction Comparison</span>
                  <span>Evaluated: {new Date(evalRun.created_at).toLocaleString()}</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                        <th className="py-2.5 px-4">ID</th>
                        <th className="py-2.5 px-4">Subject</th>
                        <th className="py-2.5 px-4">Category (Pred / Exp)</th>
                        <th className="py-2.5 px-4">Priority (Pred / Exp)</th>
                        <th className="py-2.5 px-4">Sentiment (Pred / Exp)</th>
                        <th className="py-2.5 px-4">Team (Pred / Exp)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {evalRun.summary.comparisons.map((c) => (
                        <tr key={c.ticket_id}>
                          <td className="py-2.5 px-4 font-mono font-medium text-slate-800 whitespace-nowrap">
                            {c.ticket_id}
                          </td>
                          <td className="py-2.5 px-4 text-slate-900 max-w-xs truncate">{c.subject}</td>
                          <td
                            className={`py-2.5 px-4 whitespace-nowrap ${
                              c.matches.category ? 'text-emerald-700' : 'text-red-700 font-medium'
                            }`}
                          >
                            {c.predicted?.category ?? 'ERR'} / {c.expected.category}
                          </td>
                          <td
                            className={`py-2.5 px-4 font-mono whitespace-nowrap ${
                              c.matches.priority ? 'text-emerald-700' : 'text-red-700 font-medium'
                            }`}
                          >
                            {c.predicted?.priority ?? 'ERR'} / {c.expected.priority}
                          </td>
                          <td
                            className={`py-2.5 px-4 whitespace-nowrap ${
                              c.matches.sentiment ? 'text-emerald-700' : 'text-red-700 font-medium'
                            }`}
                          >
                            {c.predicted?.sentiment ?? 'ERR'} / {c.expected.sentiment}
                          </td>
                          <td
                            className={`py-2.5 px-4 whitespace-nowrap ${
                              c.matches.team ? 'text-emerald-700' : 'text-red-700 font-medium'
                            }`}
                          >
                            {c.predicted?.team ?? 'ERR'} / {c.expected.team}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          ) : (
            <section className="bg-white border border-slate-200 rounded-xl p-8 text-center">
              <h3 className="text-sm font-semibold text-slate-900">
                No evaluation run recorded yet
              </h3>
              <p className="text-xs text-slate-600 mt-1 max-w-md mx-auto">
                Click &ldquo;Run Live Accuracy Evaluation&rdquo; to evaluate Gemini against all 20
                manually labeled ground-truth tickets and measure real classification accuracy.
              </p>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
