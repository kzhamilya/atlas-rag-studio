import { useCallback, useEffect, useState } from 'react';
import { BarChart3, Database, FileText, Loader2, RefreshCw, Terminal } from 'lucide-react';
import { DatasetView } from './components/DatasetView';
import { EvaluationLabView } from './components/EvaluationLabView';
import { RagConsoleView } from './components/RagConsoleView';
import { VectorDbView } from './components/VectorDbView';
import { VectorDbStats } from './types';

type NavTab = 'console' | 'evaluation' | 'vector' | 'dataset';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof Terminal }> = [
  { id: 'console', label: 'RAG Console', icon: Terminal },
  { id: 'evaluation', label: 'Evaluation Lab', icon: BarChart3 },
  { id: 'vector', label: 'Vector Database', icon: Database },
  { id: 'dataset', label: 'Source Dataset', icon: FileText },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('console');
  const [stats, setStats] = useState<VectorDbStats | null>(null);
  const [models, setModels] = useState<{ llm: string; planner: string; embed: string; reranker: string }>({
    llm: 'gemini-4-hydrogen',
    planner: 'gemini-3.5-flash-lite',
    embed: 'Xenova/bge-small-en-v1.5',
    reranker: 'Xenova/ms-marco-MiniLM-L-6-v2',
  });
  const [reindexing, setReindexing] = useState(false);
  const [toastError, setToastError] = useState<string | null>(null);

  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch('/api/stats');
      const data = await res.json();
      if (res.ok && data.stats) {
        setStats(data.stats);
        setModels({
          llm: data.llmModel || 'gemini-4-hydrogen',
          planner: data.plannerModel || 'gemini-3.5-flash-lite',
          embed: data.embeddingModel || 'Xenova/bge-small-en-v1.5',
          reranker: data.rerankerModel || 'Xenova/ms-marco-MiniLM-L-6-v2',
        });
        setToastError(null);
      } else if (data.error) {
        setToastError(data.error);
      }
    } catch {
      // Ignore transient startup error while server initializes
    }
  }, []);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  const handleQuickReindex = async () => {
    setReindexing(true);
    setToastError(null);
    try {
      const res = await fetch('/api/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ strategy: 'structured', chunkSize: 1350, chunkOverlap: 120 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Re-index failed');
      if (data.stats) setStats(data.stats);
    } catch (err) {
      setToastError(err instanceof Error ? err.message : 'Failed to re-index vector store.');
    } finally {
      setReindexing(false);
    }
  };

  const activeLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'RAG Console';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col md:flex-row">
      {/* Sidebar Navigation */}
      <aside className="w-full md:w-64 shrink-0 bg-white border-b md:border-b-0 md:border-r border-slate-200 flex flex-col justify-between">
        <div>
          <div className="h-14 px-5 border-b border-slate-200 flex items-center">
            <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              Atlas RAG Studio
            </span>
          </div>

          <nav className="p-3 flex md:flex-col gap-1 overflow-x-auto">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'bg-blue-50 text-blue-700'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Quiet Pipeline Summary */}
        <div className="hidden md:block p-4 border-t border-slate-200 text-xs text-slate-600 space-y-2">
          <div className="font-semibold text-slate-800">Active Pipeline</div>
          <div className="flex justify-between gap-2">
            <span>Generator</span>
            <span className="font-mono text-slate-900 truncate">{models.llm}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span>Planner</span>
            <span className="font-mono text-slate-900 truncate">{models.planner}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span>Embeddings</span>
            <span className="font-mono text-slate-900 truncate" title={models.embed}>{models.embed}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span>Reranker</span>
            <span className="font-mono text-slate-900 truncate" title={models.reranker}>{models.reranker}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span>Indexed Chunks</span>
            <span className="font-mono tabular-nums text-slate-900">
              {stats?.totalChunks ?? 0} ({stats?.chunkingStrategy ?? 'structured'})
            </span>
          </div>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="h-14 px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-8 shrink-0">
          <div className="text-sm text-slate-500 truncate">
            <span>Atlas RAG Studio</span>
            <span className="mx-2" aria-hidden="true">/</span>
            <span className="font-medium text-slate-900">{activeLabel}</span>
          </div>

          <button
            type="button"
            onClick={handleQuickReindex}
            disabled={reindexing}
            className="inline-flex items-center gap-2 px-4 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {reindexing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            {reindexing ? 'Indexing...' : 'Re-index Vector DB'}
          </button>
        </header>

        <main className="flex-1 p-6 max-w-6xl w-full mx-auto">
          {toastError && (
            <div className="mb-6 p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
              {toastError}
            </div>
          )}

          {activeTab === 'console' && <RagConsoleView stats={stats} />}
          {activeTab === 'evaluation' && <EvaluationLabView />}
          {activeTab === 'vector' && (
            <VectorDbView stats={stats} onStatsUpdated={fetchStats} />
          )}
          {activeTab === 'dataset' && <DatasetView onDatasetChanged={fetchStats} />}
        </main>
      </div>
    </div>
  );
}
