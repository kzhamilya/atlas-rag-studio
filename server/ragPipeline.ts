import { Embedder, embeddingsClient } from './embeddingsClient.ts';
import { llmClient } from './llmClient.ts';
import { Reranker } from './rerankerClient.ts';
import { runSelectiveRetrieval, SelectiveOptions } from './selectiveRetrieval.ts';
import { QueryComplexity, RagMode, SearchResult } from './types.ts';
import { LocalVectorDatabase } from './vectorDb.ts';

export interface RetrievalPipelineParams {
  query: string;
  mode: RagMode;
  topK: number;
  minScore: number;
  serviceFilter?: string;
  severityFilter?: string;
  db: LocalVectorDatabase;
  /** Query embedder; defaults to the application-wide client (EMBEDDING_PROVIDER). */
  embedder?: Embedder;
  /** Overrides for the selective mode (used by the evaluation harness for ablations). */
  selectiveOptions?: Partial<SelectiveOptions>;
  /** Cross-encoder used by the selective mode (defaults to the shared local model). */
  reranker?: Reranker;
}

export interface RetrievalPipelineOutput {
  retrievedChunks: SearchResult[];
  queryEmbeddingPreview: number[];
  embeddingDimensions: number;
  embeddingLatencyMs: number;
  searchLatencyMs: number;
  rerankLatencyMs: number;
  complexity?: QueryComplexity;
  subQueries?: string[];
  normalizedQuery?: string;
  extractedKeywords?: string[];
  outOfDomainBlocked: boolean;
  rerankNotes?: string;
}

/**
 * Orchestrates retrieval across three selectable system iterations:
 * - baseline (v0): Single-query dense cosine similarity
 * - hybrid   (v1): Dense Cosine + BM25 lexical fusion via RRF
 * - advanced (v2): Complexity-aware query decomposition + multi-query hybrid RRF
 *                  + coverage-first diversity reranking + out-of-domain gate (needs Gemini)
 * - selective(v3): Hybrid candidates + cross-encoder relevance + adaptive (budgeted) K with
 *                  query-coverage completion + relevance abstention gate (fully local)
 */
export async function runRagRetrieval(
  params: RetrievalPipelineParams
): Promise<RetrievalPipelineOutput> {
  const { query, mode, topK, minScore, serviceFilter, severityFilter, db } = params;
  const embedder = params.embedder ?? embeddingsClient;

  // --- MODE 3: SELECTIVE (Hybrid candidates + cross-encoder + adaptive K + abstention gate) ---
  if (mode === 'selective') {
    const out = await runSelectiveRetrieval({
      query,
      topK,
      db,
      embedder,
      serviceFilter,
      severityFilter,
      options: params.selectiveOptions,
      reranker: params.reranker,
    });
    return { ...out };
  }

  // --- MODE 0: BASELINE (Dense Only) ---
  if (mode === 'baseline') {
    const t0 = Date.now();
    const [queryVector] = await embedder.embedQueries([query]);
    const embeddingLatencyMs = Date.now() - t0;

    const t1 = Date.now();
    const retrievedChunks = db.search(queryVector, {
      topK,
      minScore,
      serviceFilter,
      severityFilter,
    });
    const searchLatencyMs = Date.now() - t1;

    return {
      retrievedChunks,
      queryEmbeddingPreview: queryVector.slice(0, 8),
      embeddingDimensions: queryVector.length,
      embeddingLatencyMs,
      searchLatencyMs,
      rerankLatencyMs: 0,
      outOfDomainBlocked: false,
      rerankNotes: 'Baseline single-query dense cosine similarity (no lexical fusion or reranking).',
    };
  }

  // --- MODE 1: HYBRID (Dense + BM25 via RRF) ---
  if (mode === 'hybrid') {
    const t0 = Date.now();
    const [queryVector] = await embedder.embedQueries([query]);
    const embeddingLatencyMs = Date.now() - t0;

    const t1 = Date.now();
    const retrievedChunks = db.searchHybrid(queryVector, {
      queryText: query,
      topK,
      minScore,
      serviceFilter,
      severityFilter,
    });
    const searchLatencyMs = Date.now() - t1;

    return {
      retrievedChunks,
      queryEmbeddingPreview: queryVector.slice(0, 8),
      embeddingDimensions: queryVector.length,
      embeddingLatencyMs,
      searchLatencyMs,
      rerankLatencyMs: 0,
      outOfDomainBlocked: false,
      rerankNotes: 'Hybrid Dense + BM25 Reciprocal Rank Fusion (RRF).',
    };
  }

  // --- MODE 2: ADVANCED (Complexity Classification + Multi-Query Decomposition + Diversity Reranker) ---
  const stats = db.getStats();
  const tPlan = Date.now();
  const analysis = await llmClient.analyzeAndDecomposeQuery(query, stats.services);
  const planLatencyMs = Date.now() - tPlan;

  const uniqueSubQueries = Array.from(
    new Set(
      [...analysis.subQueries, query].map((s) => s.trim()).filter(Boolean)
    )
  ).slice(0, 4);

  // Batch embed original query + sub-queries
  const tEmbed = Date.now();
  const vectors = await embedder.embedQueries(uniqueSubQueries);
  const embeddingLatencyMs = Date.now() - tEmbed;
  const primaryVector = vectors[vectors.length - 1] ?? vectors[0];

  // Run hybrid retrieval for each sub-query
  const tSearch = Date.now();
  const keywordTail = analysis.keywords.join(' ');
  const perSubQueryHits: Array<{ subQuery: string; hits: SearchResult[] }> = [];

  for (let i = 0; i < uniqueSubQueries.length; i++) {
    const sq = uniqueSubQueries[i];
    const isOriginal = sq === query;
    const hybridText = isOriginal && keywordTail ? `${sq} ${keywordTail}` : sq;
    const hits = db.searchHybrid(vectors[i], {
      queryText: hybridText,
      topK: Math.max(6, topK * 2),
      minScore: Math.max(0.2, minScore - 0.05),
      serviceFilter,
      severityFilter,
      denseWeight: 0.52,
      bm25Weight: 0.48,
      rrfK: 10,
    });
    perSubQueryHits.push({ subQuery: sq, hits });
  }
  const searchLatencyMs = Date.now() - tSearch;

  // Out-of-domain Abstention Guardrail
  const allHits = perSubQueryHits.flatMap((p) => p.hits);
  const maxDense = allHits.reduce((m, h) => Math.max(m, h.denseScore ?? 0), 0);
  const maxBm25 = allHits.reduce((m, h) => Math.max(m, h.bm25Score ?? 0), 0);

  const shouldBlockOutOfDomain =
    (!analysis.inDomain || analysis.complexity === 'out_of_domain') &&
    maxBm25 < 14.0;

  if (shouldBlockOutOfDomain) {
    return {
      retrievedChunks: [],
      queryEmbeddingPreview: primaryVector.slice(0, 8),
      embeddingDimensions: primaryVector.length,
      embeddingLatencyMs,
      searchLatencyMs,
      rerankLatencyMs: planLatencyMs,
      complexity: analysis.complexity,
      subQueries: analysis.subQueries,
      extractedKeywords: analysis.keywords,
      outOfDomainBlocked: true,
      rerankNotes: `Abstention gate triggered (${analysis.reasoning}; maxDense=${maxDense.toFixed(3)}, maxBm25=${maxBm25.toFixed(2)}).`,
    };
  }

  // Coverage-First Diversity Reranking
  const tRerank = Date.now();
  interface CandidateAccumulator {
    bestResult: SearchResult;
    aggregateScore: number;
    matchedSubQueries: Set<string>;
    keywordHits: number;
  }

  const pool = new Map<string, CandidateAccumulator>();
  const lowerKeywords = analysis.keywords.map((k) => k.toLowerCase());

  for (const group of perSubQueryHits) {
    group.hits.forEach((hit, rankIdx) => {
      const id = hit.chunk.chunkId;
      const existing = pool.get(id);
      const rankBoost = 1 / (rankIdx + 2);
      const textLower = hit.chunk.text.toLowerCase();
      const kwHits = lowerKeywords.reduce(
        (acc, kw) => (kw && textLower.includes(kw) ? acc + 1 : acc),
        0
      );

      if (!existing) {
        pool.set(id, {
          bestResult: hit,
          aggregateScore: hit.score + rankBoost * 0.2 + kwHits * 0.04,
          matchedSubQueries: new Set([group.subQuery]),
          keywordHits: kwHits,
        });
      } else {
        existing.aggregateScore += hit.score * 0.45 + rankBoost * 0.15;
        existing.matchedSubQueries.add(group.subQuery);
        if (hit.score > existing.bestResult.score) {
          existing.bestResult = hit;
        }
      }
    });
  }

  const selected: SearchResult[] = [];
  const selectedIds = new Set<string>();
  const selectedDocCounts = new Map<string, number>();

  // Pass 1: Ensure every decomposed sub-query secures its strongest unseen-document chunk
  const plannerSubQueries = perSubQueryHits.filter((g) => g.subQuery !== query);
  const pass1Groups = plannerSubQueries.length > 0 ? plannerSubQueries : perSubQueryHits;

  for (let gIdx = 0; gIdx < pass1Groups.length && selected.length < topK; gIdx++) {
    const group = pass1Groups[gIdx];
    const fallbackHit = group.hits.find((h) => !selectedIds.has(h.chunk.chunkId));
    // Only force unseen-doc diversity on genuinely multi-document queries when the unseen hit is competitive
    const unseenDocHit =
      analysis.complexity === 'discontiguous_multi_fact'
        ? group.hits.find(
            (h, idx) =>
              idx < 3 &&
              !selectedIds.has(h.chunk.chunkId) &&
              !selectedDocCounts.has(h.chunk.docId) &&
              (!fallbackHit || h.score >= fallbackHit.score * 0.65)
          )
        : undefined;
    const chosen = unseenDocHit ?? fallbackHit;

    if (chosen) {
      const acc = pool.get(chosen.chunk.chunkId)!;
      selectedIds.add(chosen.chunk.chunkId);
      selectedDocCounts.set(
        chosen.chunk.docId,
        (selectedDocCounts.get(chosen.chunk.docId) ?? 0) + 1
      );
      selected.push({
        ...acc.bestResult,
        score: Math.min(0.999, acc.bestResult.score),
        matchedSubQueries: Array.from(acc.matchedSubQueries),
        rerankReason: `Sub-query #${gIdx + 1} top coverage${unseenDocHit ? ' · unique document diversity' : ''}`,
      });
    }
  }

  // Pass 2: Fill remaining slots by diversity-penalized aggregate score
  const remainingCandidates = Array.from(pool.values())
    .filter((acc) => !selectedIds.has(acc.bestResult.chunk.chunkId))
    .sort((a, b) => {
      const aPen = selectedDocCounts.has(a.bestResult.chunk.docId) ? 0.72 : 1.0;
      const bPen = selectedDocCounts.has(b.bestResult.chunk.docId) ? 0.72 : 1.0;
      return b.aggregateScore * bPen - a.aggregateScore * aPen;
    });

  for (const acc of remainingCandidates) {
    if (selected.length >= topK) break;
    const id = acc.bestResult.chunk.chunkId;
    selectedIds.add(id);
    selectedDocCounts.set(
      acc.bestResult.chunk.docId,
      (selectedDocCounts.get(acc.bestResult.chunk.docId) ?? 0) + 1
    );
    selected.push({
      ...acc.bestResult,
      score: Math.min(0.999, acc.aggregateScore / Math.max(1, acc.matchedSubQueries.size * 0.75)),
      matchedSubQueries: Array.from(acc.matchedSubQueries),
      rerankReason: `Multi-query aggregate (${acc.matchedSubQueries.size} sub-queries, ${acc.keywordHits} keyword hits)`,
    });
  }

  const rerankLatencyMs = planLatencyMs + (Date.now() - tRerank);

  return {
    retrievedChunks: selected,
    queryEmbeddingPreview: primaryVector.slice(0, 8),
    embeddingDimensions: primaryVector.length,
    embeddingLatencyMs,
    searchLatencyMs,
    rerankLatencyMs,
    complexity: analysis.complexity,
    subQueries: analysis.subQueries,
    extractedKeywords: analysis.keywords,
    outOfDomainBlocked: false,
    rerankNotes: `${analysis.reasoning} Selected ${selected.length} chunks across ${selectedDocCounts.size} distinct documents.`,
  };
}
