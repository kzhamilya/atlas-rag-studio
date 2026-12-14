import { chunkDocument } from '../../server/chunker.ts';
import { Embedder } from '../../server/embeddingsClient.ts';
import { runRagRetrieval } from '../../server/ragPipeline.ts';
import { Reranker } from '../../server/rerankerClient.ts';
import { SelectiveOptions } from '../../server/selectiveRetrieval.ts';
import { ChunkingStrategy, RagMode, SourceDocument, VectorChunk } from '../../server/types.ts';
import { LocalVectorDatabase } from '../../server/vectorDb.ts';
import { RetrievedItem } from './metrics.ts';

/**
 * A "system" is one complete retrieval configuration of Atlas RAG Studio:
 * how documents are chunked + which retrieval pipeline mode answers the query.
 * Every system here is a real code path of the application (server/ragPipeline.ts).
 */
export interface SystemConfig {
  id: string;
  label: string;
  chunking: ChunkingStrategy;
  mode: RagMode;
  minScore: number;
  /** Needs an online LLM (Gemini planner) and cannot run offline. */
  requiresLlm?: boolean;
  description: string;
  selectiveOptions?: Partial<SelectiveOptions>;
}

export const SYSTEMS: Record<string, SystemConfig> = {
  'v0-dense-fixed': {
    id: 'v0-dense-fixed',
    label: 'v0 Dense (fixed 520-char chunks)',
    chunking: 'fixed',
    mode: 'baseline',
    minScore: 0.25,
    description: 'Module-3 baseline: fixed-window chunks + single-query dense cosine search.',
  },
  'v0b-dense-structured': {
    id: 'v0b-dense-structured',
    label: 'v0b Dense (structured chunks)',
    chunking: 'structured',
    mode: 'baseline',
    minScore: 0.25,
    description: 'Dense cosine search over the structure-aware chunks (isolates the chunking change).',
  },
  'v1-hybrid': {
    id: 'v1-hybrid',
    label: 'v1 Hybrid BM25+Dense RRF (current deterministic core)',
    chunking: 'structured',
    mode: 'hybrid',
    minScore: 0.25,
    description: 'Structured chunks + BM25/dense Reciprocal Rank Fusion. This is the retrieval core of the current system.',
  },
  'v2-advanced-llm': {
    id: 'v2-advanced-llm',
    label: 'v2 Advanced (LLM planner + multi-query + gate)',
    chunking: 'structured',
    mode: 'advanced',
    minScore: 0.25,
    requiresLlm: true,
    description: 'Gemini flash-lite query planner/decomposer + per-sub-query hybrid search + diversity rerank + OOD gate.',
  },
};

// ---- Module-4 improvement iterations (all are configurations of the `selective` mode) ----
SYSTEMS['v3a-rerank-fixedK'] = {
  id: 'v3a-rerank-fixedK',
  label: 'Iter 1: + cross-encoder rerank (fixed K)',
  chunking: 'structured',
  mode: 'selective',
  minScore: 0,
  selectiveOptions: { adaptive: false, abstain: false, normalizeQuery: false, clauseRelevance: false },
  description: 'Hybrid candidates re-ordered by the ms-marco cross-encoder; still always returns K chunks.',
};
SYSTEMS['v3b-adaptive'] = {
  id: 'v3b-adaptive',
  label: 'Iter 2: + adaptive K (relevance margin)',
  chunking: 'structured',
  mode: 'selective',
  minScore: 0,
  selectiveOptions: { adaptive: true, coverageCompletion: false, abstain: false, normalizeQuery: false, clauseRelevance: false },
  description: 'Keeps only chunks within 1.0 logit of the best cross-encoder score (K becomes a budget).',
};
SYSTEMS['v3c-adaptive-coverage'] = {
  id: 'v3c-adaptive-coverage',
  label: 'Iter 3: + query-coverage completion',
  chunking: 'structured',
  mode: 'selective',
  minScore: 0,
  selectiveOptions: { adaptive: true, coverageCompletion: true, abstain: false, normalizeQuery: false, clauseRelevance: false },
  description: 'Adds lower-ranked chunks only when they cover still-unanswered, IDF-weighted query aspects.',
};
SYSTEMS['v3d-gate'] = {
  id: 'v3d-gate',
  label: 'Iter 4: + relevance abstention gate',
  chunking: 'structured',
  mode: 'selective',
  minScore: 0,
  selectiveOptions: { normalizeQuery: false, clauseRelevance: false },
  description: 'Rerank + adaptive K + coverage completion + abstain when best relevance < -4 (pre-registered configuration).',
};
SYSTEMS['v3e-normalize'] = {
  id: 'v3e-normalize',
  label: 'Iter 5a: + KB-vocabulary typo correction',
  chunking: 'structured',
  mode: 'selective',
  minScore: 0,
  selectiveOptions: { normalizeQuery: true, clauseRelevance: false },
  description: 'Iteration 4 plus one-edit typo correction of the query against the indexed runbook vocabulary.',
};
SYSTEMS['v3-selective'] = {
  id: 'v3-selective',
  label: 'Iter 5 (final): + clause-level relevance',
  chunking: 'structured',
  mode: 'selective',
  minScore: 0,
  description: 'Final selective mode (app default): typo correction + rerank + adaptive K + clause-aware coverage completion + abstention gate.',
};

export function registerSystem(cfg: SystemConfig): void {
  SYSTEMS[cfg.id] = cfg;
}

export const CHUNK_DEFAULTS: Record<ChunkingStrategy, { chunkSize: number; chunkOverlap: number }> = {
  fixed: { chunkSize: 520, chunkOverlap: 100 },
  structured: { chunkSize: 1350, chunkOverlap: 120 },
};

const indexCache = new Map<string, LocalVectorDatabase>();

export async function buildIndex(
  docs: SourceDocument[],
  chunking: ChunkingStrategy,
  kbKey: string,
  embedder: Embedder
): Promise<LocalVectorDatabase> {
  const key = `${kbKey}|${chunking}|${embedder.model}`;
  const cached = indexCache.get(key);
  if (cached) return cached;
  const drafts = docs.flatMap((d) => chunkDocument(d, { strategy: chunking, ...CHUNK_DEFAULTS[chunking] }));
  const vectors = await embedder.embedDocuments(drafts.map((d) => d.text));
  const now = new Date(0).toISOString();
  const chunks: VectorChunk[] = drafts.map((d, i) => ({
    ...d,
    embedding: vectors[i],
    embeddingModel: embedder.model,
    indexedAt: now,
  }));
  const db = LocalVectorDatabase.inMemory(chunks, embedder.model, chunking);
  indexCache.set(key, db);
  return db;
}

export async function runSystem(
  system: SystemConfig,
  db: LocalVectorDatabase,
  query: string,
  topK: number,
  embedder: Embedder,
  reranker?: Reranker
): Promise<{ items: RetrievedItem[]; latencyMs: number; notes?: string }> {
  const t0 = performance.now();
  const out = await runRagRetrieval({
    query,
    mode: system.mode,
    topK,
    minScore: system.minScore,
    db,
    embedder,
    selectiveOptions: system.selectiveOptions,
    reranker,
  });
  // Embedding time is excluded (vectors are cached in the harness); latency = retrieval compute.
  const latencyMs = performance.now() - t0 - (out.embeddingLatencyMs ?? 0);
  const notes = [
    out.complexity ? `complexity=${out.complexity}` : '',
    out.outOfDomainBlocked ? 'abstained' : '',
    out.rerankNotes ?? '',
  ]
    .filter(Boolean)
    .join(' | ');
  return {
    items: out.retrievedChunks.map((r) => ({ chunkId: r.chunk.chunkId, docId: r.chunk.docId, text: r.chunk.text })),
    latencyMs: Math.max(0, latencyMs),
    notes,
  };
}
