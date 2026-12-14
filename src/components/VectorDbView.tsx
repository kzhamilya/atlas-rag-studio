import React, { useEffect, useState } from 'react';
import { Loader2, RefreshCw, Search } from 'lucide-react';
import { ChunkingStrategy, SearchResult, VectorChunkSummary, VectorDbStats } from '../types';

interface VectorDbViewProps {
  stats: VectorDbStats | null;
  onStatsUpdated: () => void;
}

export const VectorDbView: React.FC<VectorDbViewProps> = ({ stats, onStatsUpdated }) => {
  const [chunks, setChunks] = useState<VectorChunkSummary[]>([]);
  const [loadingChunks, setLoadingChunks] = useState(true);
  const [filterService, setFilterService] = useState('ALL');
  const [filterText, setFilterText] = useState('');

  const [vectorQuery, setVectorQuery] = useState('ERR-CHK-5039 redis connection pool');
  const [searchMode, setSearchMode] = useState<'hybrid' | 'baseline'>('hybrid');
  const [searching, setSearching] = useState(false);
  const [searchLatency, setSearchLatency] = useState<{ embed: number; search: number; mode: string } | null>(null);
  const [searchResults, setSearchResults] = useState<SearchResult[] | null>(null);

  const [strategy, setStrategy] = useState<ChunkingStrategy>('structured');
  const [chunkSize, setChunkSize] = useState(1350);
  const [chunkOverlap, setChunkOverlap] = useState(120);
  const [reindexing, setReindexing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadChunks = async (service = filterService, q = filterText) => {
    setLoadingChunks(true);
    try {
      const params = new URLSearchParams();
      if (service && service !== 'ALL') params.set('service', service);
      if (q.trim()) params.set('q', q.trim());
      const res = await fetch(`/api/chunks?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load chunks');
      setChunks(data.chunks ?? []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to fetch chunks.');
    } finally {
      setLoadingChunks(false);
    }
  };

  useEffect(() => {
    loadChunks();
  }, [filterService]);

  const handleStrategyChange = (next: ChunkingStrategy) => {
    setStrategy(next);
    if (next === 'fixed') {
      setChunkSize(520);
      setChunkOverlap(100);
    } else {
      setChunkSize(1350);
      setChunkOverlap(120);
    }
  };

  const handleVectorSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vectorQuery.trim()) return;
    setSearching(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/vector/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: vectorQuery, mode: searchMode, topK: 5, minScore: 0.1 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Vector search failed');
      setSearchResults(data.results ?? []);
      setSearchLatency({
        embed: data.embeddingLatencyMs,
        search: data.searchLatencyMs,
        mode: data.mode || searchMode,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Vector search failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleReindex = async () => {
    setReindexing(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ strategy, chunkSize, chunkOverlap }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ingestion failed');
      setStatusMsg(
        `Indexed ${data.summary.documentsProcessed} documents into ${data.summary.chunksIndexed} ${data.summary.strategy} chunks (${data.summary.dimensions}d vectors).`
      );
      onStatsUpdated();
      await loadChunks();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Ingestion failed.');
    } finally {
      setReindexing(false);
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div className="space-y-8">
      {/* Metrics Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Indexed Chunks</div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {stats?.totalChunks ?? 0}
          </div>
          <div className="text-xs text-slate-500 font-mono mt-0.5">
            strategy: {stats?.chunkingStrategy ?? 'structured'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Source Documents</div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {stats?.totalDocuments ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Embedding Dimensions</div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {stats?.dimensions ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Local Store Size</div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {formatBytes(stats?.storageBytes ?? 0)}
          </div>
        </div>
      </section>

      {/* Ingestion & Chunking Controls */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Ingestion &amp; Chunking Configuration
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Runs the chunker, Okapi BM25 index, and <code className="font-mono">gemini-embedding-2</code> client across all source documents.
            </p>
          </div>
          <button
            type="button"
            onClick={handleReindex}
            disabled={reindexing}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {reindexing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
            {reindexing ? 'Indexing Vectors...' : 'Rebuild Vector Index'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-6 pt-3 border-t border-slate-100 text-xs text-slate-600">
          <label className="flex items-center gap-2">
            <span className="font-medium text-slate-700">Strategy</span>
            <select
              value={strategy}
              onChange={(e) => handleStrategyChange(e.target.value as ChunkingStrategy)}
              className="px-2.5 py-1 border border-slate-200 rounded-md bg-white text-slate-900"
            >
              <option value="structured">Structure-Aware Markdown (Module 4)</option>
              <option value="fixed">Fixed-Window Baseline (Module 3)</option>
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span className="font-medium text-slate-700">Max Size (chars)</span>
            <input
              type="number"
              min={250}
              max={2500}
              step={50}
              value={chunkSize}
              onChange={(e) => setChunkSize(Number(e.target.value))}
              className="w-24 px-2.5 py-1 border border-slate-200 rounded-md font-mono tabular-nums text-slate-900"
            />
          </label>
          <label className="flex items-center gap-2">
            <span className="font-medium text-slate-700">Overlap (chars)</span>
            <input
              type="number"
              min={0}
              max={500}
              step={20}
              value={chunkOverlap}
              onChange={(e) => setChunkOverlap(Number(e.target.value))}
              className="w-24 px-2.5 py-1 border border-slate-200 rounded-md font-mono tabular-nums text-slate-900"
            />
          </label>
          {stats?.lastIndexedAt && (
            <span className="font-mono text-slate-500">
              Last indexed: {new Date(stats.lastIndexedAt).toLocaleString()}
            </span>
          )}
        </div>

        {statusMsg && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
            {statusMsg}
          </div>
        )}
        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
            {errorMsg}
          </div>
        )}
      </section>

      {/* Direct Dense vs Hybrid BM25+Dense Search Tester */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Dense vs. Hybrid BM25 + RRF Search Tester
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Inspect raw dense cosine similarity alongside domain-aware Okapi BM25 lexical scoring without invoking the LLM.
            </p>
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setSearchMode('hybrid')}
              className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                searchMode === 'hybrid'
                  ? 'bg-white text-blue-700 border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Hybrid BM25 + Dense
            </button>
            <button
              type="button"
              onClick={() => setSearchMode('baseline')}
              className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                searchMode === 'baseline'
                  ? 'bg-white text-blue-700 border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Pure Dense Cosine
            </button>
          </div>
        </div>

        <form onSubmit={handleVectorSearch} className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={vectorQuery}
              onChange={(e) => setVectorQuery(e.target.value)}
              placeholder="Enter technical code or semantic search phrase..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
            />
          </div>
          <button
            type="submit"
            disabled={searching || !vectorQuery.trim()}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {searching ? 'Searching...' : 'Test Retrieval'}
          </button>
        </form>

        {searchResults && (
          <div className="space-y-3 pt-2">
            {searchLatency && (
              <div className="text-xs font-mono tabular-nums text-slate-500">
                Mode: {searchLatency.mode} · Top {searchResults.length} results · Embed {searchLatency.embed} ms · Search {searchLatency.search} ms
              </div>
            )}
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
              {searchResults.map((res) => (
                <div key={res.chunk.chunkId} className="p-3.5 bg-white space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-semibold text-slate-900">
                      {res.chunk.chunkId} · {res.chunk.service} · {res.chunk.severity}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-blue-700">
                      score {res.score.toFixed(4)}
                      {res.denseScore !== undefined ? ` · dense ${res.denseScore.toFixed(3)}` : ''}
                      {res.bm25Score !== undefined && res.bm25Score > 0
                        ? ` · bm25 ${res.bm25Score.toFixed(2)}`
                        : ''}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 line-clamp-3">{res.chunk.text}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Stored Chunks Table */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900">
            Stored Vector Chunks ({chunks.length})
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={filterService}
              onChange={(e) => setFilterService(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="ALL">All services</option>
              {(stats?.services ?? []).map((svc) => (
                <option key={svc} value={svc}>
                  {svc}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') loadChunks(filterService, filterText);
              }}
              placeholder="Filter keyword + Enter"
              className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
            />
            <button
              type="button"
              onClick={() => loadChunks(filterService, filterText)}
              className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg cursor-pointer"
            >
              Filter
            </button>
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-3">Chunk ID</th>
                <th className="py-2.5 px-3">Service · Severity</th>
                <th className="py-2.5 px-3 text-right">Chars</th>
                <th className="py-2.5 px-3">Embedding Vector Preview</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {loadingChunks ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-500">
                    Loading indexed vector chunks...
                  </td>
                </tr>
              ) : chunks.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-500">
                    No chunks found. Click Rebuild Vector Index above to populate the vector store.
                  </td>
                </tr>
              ) : (
                chunks.map((chunk) => (
                  <tr key={chunk.chunkId} className="hover:bg-slate-50 align-top">
                    <td className="py-2.5 px-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                      {chunk.chunkId}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700">
                      <div className="font-medium text-slate-900">{chunk.title}</div>
                      <div className="text-slate-500 mt-0.5">
                        {chunk.service} · {chunk.severity}
                        {chunk.section ? ` · ${chunk.section}` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {chunk.charCount}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600">
                      [{chunk.embeddingPreview.slice(0, 5).map((n) => n.toFixed(4)).join(', ')}, ...]
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
