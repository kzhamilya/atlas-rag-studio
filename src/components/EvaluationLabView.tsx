import React, { useEffect, useState } from 'react';
import { Download, Loader2, Play } from 'lucide-react';
import { EvalSummary } from '../types';
import { MarkdownText } from './MarkdownText';

const CATEGORY_LABELS: Record<string, string> = {
  exact_identifier: 'Exact identifier',
  symptom_paraphrase: 'Symptom paraphrase',
  entity_disambiguation: 'Entity disambiguation',
  multi_doc: 'Multi-document',
  policy_lookup: 'Policy lookup (long docs)',
  out_of_domain: 'Out-of-domain (abstention)',
};

function pct(val: number | undefined, digits = 1): string {
  return val === undefined || !Number.isFinite(val) ? '—' : `${(val * 100).toFixed(digits)}%`;
}

function signed(val: number, digits = 1): string {
  return Number.isFinite(val) ? `${val >= 0 ? '+' : ''}${(val * 100).toFixed(digits)}%` : '—';
}

export const EvaluationLabView: React.FC = () => {
  const [summary, setSummary] = useState<EvalSummary | null>(null);
  const [reportMd, setReportMd] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      fetch('/api/eval/results').then((r) => r.json()),
      fetch('/api/report').then((r) => r.json()),
    ])
      .then(([evalData, reportData]) => {
        if (evalData?.summary) setSummary(evalData.summary as EvalSummary);
        if (reportData?.markdown) setReportMd(reportData.markdown as string);
      })
      .catch(() => setError('Unable to load cached evaluation results.'))
      .finally(() => setLoading(false));
  }, []);

  const handleRunBenchmark = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await fetch('/api/eval/run', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Benchmark run failed.');
      if (data.summary) setSummary(data.summary as EvalSummary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to execute evaluation suite.');
    } finally {
      setRunning(false);
    }
  };

  const handleDownloadReport = () => {
    const blob = new Blob([reportMd], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'RAG_IMPROVEMENT_REPORT.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
        Loading evaluation results and report...
      </div>
    );
  }

  const ref = summary?.systems.find((s) => s.id === summary.reference);
  const final = summary?.systems[summary.systems.length - 1];

  return (
    <div className="space-y-8">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight">Automated RAG Evaluation Lab</h1>
            <p className="text-sm text-slate-600 mt-1">
              {summary
                ? `${summary.benchmark.cases} labelled questions (dev ${summary.benchmark.dev} / held-out test ${summary.benchmark.test}) over a ${summary.corpusDocuments}-runbook KB · embeddings: ${summary.embedding.provider} ${summary.embedding.model} · run "${summary.label}".`
                : 'No evaluation run found. Run `npm run eval` to produce eval/results/iterations.json.'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {summary
                ? `The full matrix (${summary.systems.length} systems × ${summary.conditions.length} operational conditions) runs from the terminal with "npm run eval"; cold-call latency with "npm run latency". `
                : ''}
              The button re-measures the primary condition for the reference and final systems with the server's embedding backend.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleDownloadReport}
              disabled={!reportMd}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Report (.md)
            </button>
            <button
              type="button"
              onClick={handleRunBenchmark}
              disabled={running}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              {running ? 'Running (this takes a few minutes)...' : 'Re-measure primary condition'}
            </button>
          </div>
        </div>
        {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">{error}</div>}
      </section>

      {summary && ref && final && (
        <>
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Clean &amp; Complete Context @3 (primary)</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">{pct(final.test.ccc)}</span>
                {final.vsReference && (
                  <span className="text-xs font-mono font-semibold text-emerald-700">
                    {signed(final.vsReference.cccRelLift)} vs {ref.id}
                  </span>
                )}
              </div>
              <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
                {ref.id} {pct(ref.test.ccc)}
                {final.vsReference ? ` · 95% CI of lift ${signed(final.vsReference.cccRelLiftCI[0], 0)}…${signed(final.vsReference.cccRelLiftCI[1], 0)}` : ''}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Complete Evidence @3 (guardrail)</div>
              <div className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums">{pct(final.test.cer)}</div>
              <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
                {ref.id} {pct(ref.test.cer)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Wrong-service runbook in context</div>
              <div className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
                {pct(final.test.siblingContamination)}
              </div>
              <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
                {ref.id} {pct(ref.test.siblingContamination)} · avg chunks {final.test.avgChunks.toFixed(2)} vs {ref.test.avgChunks.toFixed(2)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Out-of-domain abstention</div>
              <div className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums">{pct(final.test.oodAbstention)}</div>
              <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
                {ref.id} {pct(ref.test.oodAbstention)} · false abstention {pct(final.test.falseAbstention)}
              </div>
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Systems on the held-out test split (full KB, K = 3)</h2>
              <p className="text-xs text-slate-500 mt-0.5">Each row is a real retrieval configuration of this application; iterations 1–5 are stages of the selective mode.</p>
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-3">System</th>
                    <th className="py-2.5 px-3 text-right">CCC@3</th>
                    <th className="py-2.5 px-3 text-right">Lift vs ref</th>
                    <th className="py-2.5 px-3 text-right">CER@3</th>
                    <th className="py-2.5 px-3 text-right">Sibling contam.</th>
                    <th className="py-2.5 px-3 text-right">Ctx precision</th>
                    <th className="py-2.5 px-3 text-right">OOD abstain</th>
                    <th className="py-2.5 px-3 text-right">Avg chunks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs tabular-nums font-mono">
                  {summary.systems.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50 align-top">
                      <td className="py-2.5 px-3 font-sans text-slate-900">
                        <div className="font-medium">{s.label}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5 max-w-sm">{s.description}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold">{pct(s.test.ccc)}</td>
                      <td className="py-2.5 px-3 text-right text-slate-700">
                        {s.vsReference ? signed(s.vsReference.cccRelLift) : 'ref'}
                      </td>
                      <td className="py-2.5 px-3 text-right">{pct(s.test.cer)}</td>
                      <td className="py-2.5 px-3 text-right">{pct(s.test.siblingContamination)}</td>
                      <td className="py-2.5 px-3 text-right">{pct(s.test.contextPrecision)}</td>
                      <td className="py-2.5 px-3 text-right">{pct(s.test.oodAbstention)}</td>
                      <td className="py-2.5 px-3 text-right">{s.test.avgChunks.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Question categories and operational conditions (test split)</h2>
              <p className="text-xs text-slate-500 mt-0.5">Cells show CCC / CER (out-of-domain rows and the conditions table also show abstention).</p>
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Category</th>
                    {summary.systems.map((s) => (
                      <th key={s.id} className="py-2.5 px-3 text-right font-mono">{s.id}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs tabular-nums font-mono">
                  {Object.keys(CATEGORY_LABELS).map((cat) => (
                    <tr key={cat} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-sans text-slate-900">
                        {CATEGORY_LABELS[cat]} <span className="text-slate-500">({summary.systems[0].byCategory[cat]?.n ?? 0})</span>
                      </td>
                      {summary.systems.map((s) => {
                        const c = s.byCategory[cat];
                        return (
                          <td key={s.id} className="py-2.5 px-3 text-right text-slate-700">
                            {!c ? '—' : cat === 'out_of_domain' ? pct(c.ood, 0) : `${pct(c.ccc, 0)} / ${pct(c.cer, 0)}`}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Condition</th>
                    {summary.systems.map((s) => (
                      <th key={s.id} className="py-2.5 px-3 text-right font-mono">{s.id}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs tabular-nums font-mono">
                  {summary.conditions.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-sans text-slate-900">{c.label}</td>
                      {summary.systems.map((s) => {
                        const v = s.byCondition[c.id];
                        return (
                          <td key={s.id} className="py-2.5 px-3 text-right text-slate-700">
                            {v ? `${pct(v.ccc, 0)} / ${pct(v.cer, 0)} · ${pct(v.ood, 0)}` : '—'}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="text-xs font-mono text-slate-500 pb-3 mb-4 border-b border-slate-100">RAG_IMPROVEMENT_REPORT.md</div>
        <MarkdownText content={reportMd} />
      </section>
    </div>
  );
};
