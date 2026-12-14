import React, { useState } from 'react';
import { ArrowRight, ChevronDown, ChevronRight, Columns2, Loader2, Search, ShieldAlert } from 'lucide-react';
import { RagMode, RagQueryResponse, VectorDbStats } from '../types';
import { MarkdownText } from './MarkdownText';

interface RagConsoleViewProps {
  stats: VectorDbStats | null;
}

const SAMPLE_QUESTIONS = [
  'For the cart service, what Redis connected-client count means the pool is leaking?',
  'During a SEV-1 checkout 503 outage with Redis pool timeouts, what is our PagerDuty acknowledgement SLA and what command flushes idle Redis connections?',
  'Ledger replica lag during month-end close - who must approve a failover, and what does the change freeze policy say about month-end?',
  'Redis Sentinel failover for the recommendations cache - which command promotes a replica?',
];

const MODE_OPTIONS: Array<{ id: RagMode; label: string; hint: string }> = [
  { id: 'baseline', label: 'Baseline Dense', hint: 'v0: Single-query cosine' },
  { id: 'hybrid', label: 'Hybrid RRF', hint: 'v1: Dense + BM25 fusion (fixed top-K)' },
  { id: 'advanced', label: 'Advanced Multi-Query', hint: 'v2: Gemini planner + diversity rerank + gate (needs API key)' },
  { id: 'selective', label: 'Selective (default)', hint: 'v3: Cross-encoder rerank + adaptive K + coverage completion + abstention gate' },
];

export const RagConsoleView: React.FC<RagConsoleViewProps> = ({ stats }) => {
  const [query, setQuery] = useState(SAMPLE_QUESTIONS[1]);
  const [mode, setMode] = useState<RagMode>('selective');
  const [topK, setTopK] = useState(3);
  const [minScore, setMinScore] = useState(0.25);
  const [serviceFilter, setServiceFilter] = useState('ALL');
  const [compareDirect, setCompareDirect] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RagQueryResponse | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);

  const runQuery = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? query).trim();
    if (!q) return;
    if (overrideQuery) setQuery(overrideQuery);

    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/rag/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q,
          mode,
          topK,
          minScore,
          serviceFilter,
          compareDirect,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to execute RAG query.');
      }
      setResult(data as RagQueryResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unexpected query error.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runQuery();
  };

  return (
    <div className="space-y-8">
      {/* Query Composer */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
              Incident RAG Console
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Compare Baseline Dense, Hybrid RRF, Advanced Multi-Query and Selective retrieval with full intermediate inspection. In Selective mode Top-K is a budget: only chunks that are relevant or answer an uncovered part of the question are passed to the LLM.
            </p>
          </div>
          {stats && (
            <div className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
              {stats.totalDocuments} docs · {stats.totalChunks} {stats.chunkingStrategy} chunks · {stats.dimensions || 0}d
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Retrieval Mode Selector */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-700 mr-1">Retrieval Mode:</span>
            <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-slate-50 p-0.5 gap-0.5">
              {MODE_OPTIONS.map((opt) => {
                const active = mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setMode(opt.id)}
                    title={opt.hint}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-white text-blue-700 border border-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <span className="text-xs text-slate-500">
              {MODE_OPTIONS.find((m) => m.id === mode)?.hint}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ask about internal error codes, cross-runbook incidents, SLAs, or out-of-domain checks..."
                className="w-full pl-10 pr-4 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
            <button
              type="submit"
              disabled={loading || !query.trim()}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Running Pipeline
                </>
              ) : (
                <>
                  Run RAG Query
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>

          {/* Pipeline Controls */}
          <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-slate-100 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-5">
              <label className="flex items-center gap-2">
                <span className="font-medium text-slate-700">Top-K</span>
                <select
                  value={topK}
                  onChange={(e) => setTopK(Number(e.target.value))}
                  className="px-2 py-1 bg-white border border-slate-200 rounded-md font-mono tabular-nums text-slate-800"
                >
                  {[2, 3, 4, 6, 8].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-2">
                <span className="font-medium text-slate-700">Min Score</span>
                <select
                  value={minScore}
                  onChange={(e) => setMinScore(Number(e.target.value))}
                  className="px-2 py-1 bg-white border border-slate-200 rounded-md font-mono tabular-nums text-slate-800"
                >
                  {[0.1, 0.2, 0.25, 0.35, 0.45, 0.55].map((s) => (
                    <option key={s} value={s}>
                      {s.toFixed(2)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-2">
                <span className="font-medium text-slate-700">Service</span>
                <select
                  value={serviceFilter}
                  onChange={(e) => setServiceFilter(e.target.value)}
                  className="px-2 py-1 bg-white border border-slate-200 rounded-md text-slate-800"
                >
                  <option value="ALL">All services</option>
                  {(stats?.services ?? []).map((svc) => (
                    <option key={svc} value={svc}>
                      {svc}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <button
              type="button"
              onClick={() => setCompareDirect((v) => !v)}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                compareDirect
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              Compare with Raw LLM: {compareDirect ? 'On' : 'Off'}
            </button>
          </div>
        </form>

        {/* Quick Incident Test Prompts */}
        <div className="mt-4 pt-3 border-t border-slate-100 space-y-1.5">
          <div className="text-xs font-medium text-slate-500">
            Test scenarios (exact code, multi-runbook incident, negative control):
          </div>
          <div className="flex flex-col gap-1">
            {SAMPLE_QUESTIONS.map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => runQuery(sample)}
                disabled={loading}
                className="text-xs text-slate-600 hover:text-blue-700 hover:underline text-left cursor-pointer"
              >
                "{sample}"
              </button>
            ))}
          </div>
        </div>
      </section>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800">
          <span className="font-semibold">Error:</span> {error}
        </div>
      )}

      {/* Results Area */}
      {!result && !loading && (
        <section className="bg-white border border-slate-200 rounded-xl p-8 text-center">
          <h2 className="text-base font-semibold text-slate-900">
            Ready to execute inspectable RAG retrieval
          </h2>
          <p className="text-sm text-slate-600 mt-1 max-w-xl mx-auto">
            Select a retrieval mode above and run any incident question to inspect lexical + dense scoring, cross-encoder relevance, adaptive context selection and grounded generation.
          </p>
        </section>
      )}

      {loading && (
        <section className="bg-white border border-slate-200 rounded-xl p-8 space-y-4 animate-pulse">
          <div className="h-4 w-48 bg-slate-200 rounded" />
          <div className="h-3 w-full bg-slate-100 rounded" />
          <div className="h-3 w-5/6 bg-slate-100 rounded" />
          <div className="h-3 w-2/3 bg-slate-100 rounded" />
        </section>
      )}

      {result && !loading && (
        <>
          {result.trace.outOfDomainBlocked && (
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-3 text-xs text-amber-900">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Out-of-Domain Abstention Gate Triggered</div>
                <div className="mt-0.5 text-amber-800">
                  {result.trace.rerankNotes || 'Query fell outside the internal Atlas runbook corpus; 0 chunks were passed to the generator.'}
                </div>
              </div>
            </div>
          )}

          {/* Answer Comparison Grid */}
          <section
            className={
              result.directAnswer !== undefined
                ? 'grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch'
                : 'grid grid-cols-1'
            }
          >
            {/* RAG Answer */}
            <article className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col">
              <div className="flex items-center justify-between gap-4 pb-3 mb-4 border-b border-slate-100">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    RAG-Grounded Copilot Response ({result.trace.mode})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                    {result.trace.retrievedChunks.length} context chunks · {result.trace.llmLatencyMs} ms LLM
                  </p>
                </div>
                <span
                  className={`text-xs font-medium whitespace-nowrap ${
                    result.trace.outOfDomainBlocked ? 'text-amber-700' : 'text-emerald-700'
                  }`}
                >
                  {result.trace.outOfDomainBlocked ? 'Clean Abstention' : 'Grounded in Vector DB'}
                </span>
              </div>
              <div className="flex-1">
                <MarkdownText content={result.ragAnswer} />
              </div>
            </article>

            {/* Optional Direct LLM Answer (No RAG) */}
            {result.directAnswer !== undefined && (
              <article className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col">
                <div className="flex items-center justify-between gap-4 pb-3 mb-4 border-b border-slate-100">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Direct LLM Response (No RAG)
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                      0 retrieved chunks · {result.directLatencyMs ?? 0} ms
                    </p>
                  </div>
                  <span className="text-xs font-medium text-amber-700 whitespace-nowrap">
                    Base Model Only
                  </span>
                </div>
                <div className="flex-1">
                  <MarkdownText content={result.directAnswer} />
                </div>
              </article>
            )}
          </section>

          {/* Inspectable Pipeline Trace */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-100">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Inspectable Retrieval &amp; Reranking Trace
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Full visibility into complexity planning, query decomposition, dense + BM25 scoring, and context assembly.
                </p>
              </div>
              <div className="text-xs font-mono tabular-nums text-slate-600">
                Plan/Rerank {result.trace.rerankLatencyMs} ms · Embed {result.trace.embeddingLatencyMs} ms · Search {result.trace.searchLatencyMs} ms · LLM {result.trace.llmLatencyMs} ms
              </div>
            </div>

            {/* Stage 0: Query Complexity & Sub-Queries (Advanced Mode) */}
            {(result.trace.complexity || result.trace.rerankNotes) && (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">
                    0. Query Planner / Reranker / Context Selection
                  </span>
                  {result.trace.complexity && (
                    <span className="font-mono text-blue-700 font-semibold">
                      complexity: {result.trace.complexity}
                    </span>
                  )}
                </div>
                {result.trace.rerankNotes && (
                  <p className="text-slate-600">{result.trace.rerankNotes}</p>
                )}
                {result.trace.normalizedQuery && (
                  <div className="font-mono text-slate-600">
                    <span className="font-sans font-medium text-slate-700">Normalised query: </span>
                    {result.trace.normalizedQuery}
                  </div>
                )}
                {result.trace.subQueries && result.trace.subQueries.length > 0 && (
                  <div className="pt-1">
                    <span className="font-medium text-slate-700">
                      {result.trace.mode === 'selective' ? 'Question clauses:' : 'Decomposed Sub-Queries:'}
                    </span>
                    <ul className="list-disc pl-5 mt-1 space-y-0.5 font-mono text-slate-700">
                      {result.trace.subQueries.map((sq, idx) => (
                        <li key={idx}>{sq}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {result.trace.extractedKeywords && result.trace.extractedKeywords.length > 0 && (
                  <div className="font-mono text-slate-600 pt-1">
                    <span className="font-sans font-medium text-slate-700">
                      {result.trace.mode === 'selective' ? 'Weighted query aspects: ' : 'BM25 Keywords: '}
                    </span>
                    {result.trace.extractedKeywords.join(' · ')}
                  </div>
                )}
              </div>
            )}

            {/* Stage 1: Query Vector */}
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-700">
                1. Query Embedding Vector ({result.trace.embeddingDimensions} dimensions)
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg font-mono text-xs text-slate-700 overflow-x-auto tabular-nums">
                [{result.trace.queryEmbeddingPreview.map((v) => v.toFixed(5)).join(', ')}, ...]
              </div>
            </div>

            {/* Stage 2: Retrieved Chunks */}
            <div className="space-y-3">
              <div className="text-xs font-semibold text-slate-700">
                2. Retrieved Vector Database Chunks ({result.trace.retrievedChunks.length} matches)
              </div>

              {result.trace.retrievedChunks.length === 0 ? (
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
                  {result.trace.outOfDomainBlocked
                    ? '0 chunks retrieved because the abstention gate judged that no runbook in the knowledge base answers this question.'
                    : `No chunks met the minimum score threshold (${result.trace.minScore.toFixed(2)}).`}
                </div>
              ) : (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                  {result.trace.retrievedChunks.map((item) => (
                    <div key={item.chunk.chunkId} className="p-4 bg-white space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            {item.chunk.chunkId}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-slate-800">{item.chunk.title}</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.chunk.service}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-slate-700">{item.chunk.severity}</span>
                        </div>
                        <div className="text-xs font-mono tabular-nums font-semibold text-blue-700">
                          final {item.score.toFixed(4)}
                          {item.rerankScore !== undefined ? ` · cross-enc ${item.rerankScore.toFixed(2)}` : ''}
                          {item.denseScore !== undefined ? ` · dense ${item.denseScore.toFixed(3)}` : ''}
                          {item.bm25Score !== undefined && item.bm25Score > 0
                            ? ` · bm25 ${item.bm25Score.toFixed(2)}`
                            : ''}
                        </div>
                      </div>
                      {item.rerankReason && (
                        <div className="text-[11px] font-mono text-slate-500">
                          Selection reason: {item.rerankReason}
                        </div>
                      )}
                      <pre className="text-xs text-slate-700 whitespace-pre-wrap font-sans leading-relaxed bg-slate-50 p-3 rounded border border-slate-100">
                        {item.chunk.text}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Stage 3: Assembled Context Prompt */}
            <div>
              <button
                type="button"
                onClick={() => setShowPrompt((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
              >
                {showPrompt ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
                3. View Assembled Context-Window Prompt Sent to LLM
              </button>
              {showPrompt && (
                <pre className="mt-2 p-4 bg-slate-900 text-slate-100 rounded-lg text-xs font-mono whitespace-pre-wrap overflow-x-auto leading-relaxed">
                  {result.trace.assembledPrompt}
                </pre>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
};
