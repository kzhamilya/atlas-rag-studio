import { Embedder } from './embeddingsClient.ts';
import {
  buildCoverageIndex,
  buildSurfaceVocabulary,
  contentTerms,
  correctQuery,
  loadEnglishWords,
  CoverageIndex,
  coveredTerms,
  massOf,
  splitClauses,
  SurfaceVocabulary,
  weightQueryTerms,
} from './queryCoverage.ts';
import { getReranker, Reranker } from './rerankerClient.ts';
import { SearchResult } from './types.ts';
import { LocalVectorDatabase } from './vectorDb.ts';

/**
 * Selective context retrieval ("selective" mode).
 *
 * Problem it solves: hybrid retrieval ranks the right runbook first ~94% of the time, but a
 * fixed top-K always fills the remaining K-1 slots with the most similar *other* documents.
 * In a template-driven runbook KB those are sibling runbooks for other services (different
 * thresholds, scripts and channels for the same symptom) and postmortems with outdated values.
 *
 * Pipeline:
 *   1. Candidate generation   – existing hybrid BM25 + dense RRF, top `candidatePool`.
 *   2. Cross-encoder rerank   – ms-marco-MiniLM reads (query, chunk) jointly; relevance logit.
 *   3. Abstention gate        – if even the best candidate is below `abstainBelow`, return nothing.
 *   4. Adaptive selection     – keep the best chunk, then add a chunk only if
 *        (a) its relevance is within `nearTopMargin` logits of the best (genuine ambiguity), or
 *        (b) it covers query aspects the selected chunks do not cover (IDF mass >= `minCoverageGain`)
 *            and its relevance is above `coverageFloor` (multi-part questions).
 *      K is therefore a *budget*, not a quota.
 *   Iteration 5 (robustness) adds two query-side steps:
 *   0. Query normalisation    – one-edit typos are corrected against the KB's own vocabulary
 *                               ("bakset" -> "basket") before retrieval, reranking and coverage.
 *   2b. Clause-level relevance – multi-part questions are split into clauses; a chunk that covers
 *                               an unanswered clause is judged by its relevance to THAT clause
 *                               (>= `clauseFloor`), and the abstention gate is lifted when any
 *                               clause is answered with relevance >= `abstainBelow`.
 */
export interface SelectiveOptions {
  candidatePool: number;
  rerank: boolean;
  adaptive: boolean;
  coverageCompletion: boolean;
  abstain: boolean;
  /** Iteration 5: correct one-edit typos against the KB vocabulary. */
  normalizeQuery: boolean;
  /** Iteration 5: judge completion candidates and the abstention gate per clause. */
  clauseRelevance: boolean;
  clauseFloor: number;
  nearTopMargin: number;
  minCoverageGain: number;
  coverageFloor: number;
  abstainBelow: number;
}

export const SELECTIVE_DEFAULTS: SelectiveOptions = {
  candidatePool: 10,
  rerank: true,
  adaptive: true,
  coverageCompletion: true,
  abstain: true,
  normalizeQuery: true,
  clauseRelevance: true,
  clauseFloor: -4.0,
  nearTopMargin: 1.0,
  minCoverageGain: 0.08,
  coverageFloor: -8.0,
  abstainBelow: -4.0,
};

const coverageIndexCache = new WeakMap<
  LocalVectorDatabase,
  { size: number; index: CoverageIndex; vocab: SurfaceVocabulary }
>();

function getCoverageIndex(db: LocalVectorDatabase): { index: CoverageIndex; vocab: SurfaceVocabulary } {
  const chunks = db.getAllChunks();
  const cached = coverageIndexCache.get(db);
  if (cached && cached.size === chunks.length) return cached;
  const entry = {
    size: chunks.length,
    index: buildCoverageIndex(chunks),
    vocab: buildSurfaceVocabulary(chunks.map((c) => c.text)),
  };
  coverageIndexCache.set(db, entry);
  return entry;
}

export interface SelectiveOutput {
  retrievedChunks: SearchResult[];
  outOfDomainBlocked: boolean;
  queryEmbeddingPreview: number[];
  embeddingDimensions: number;
  embeddingLatencyMs: number;
  searchLatencyMs: number;
  rerankLatencyMs: number;
  extractedKeywords: string[];
  rerankNotes: string;
  /** Query after vocabulary normalisation (only when it changed). */
  normalizedQuery?: string;
  subQueries?: string[];
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

export async function runSelectiveRetrieval(params: {
  query: string;
  topK: number;
  db: LocalVectorDatabase;
  embedder: Embedder;
  serviceFilter?: string;
  severityFilter?: string;
  options?: Partial<SelectiveOptions>;
  reranker?: Reranker;
}): Promise<SelectiveOutput> {
  const o: SelectiveOptions = { ...SELECTIVE_DEFAULTS, ...(params.options ?? {}) };
  const { topK, db } = params;
  const { index: coverage, vocab } = getCoverageIndex(db);
  const correction = o.normalizeQuery
    ? correctQuery(params.query, vocab, await loadEnglishWords())
    : { text: params.query, corrections: [] as string[] };
  const query = correction.text;
  const reranker = params.reranker ?? getReranker();

  const t0 = Date.now();
  const [queryVector] = await params.embedder.embedQueries([query]);
  const embeddingLatencyMs = Date.now() - t0;

  const t1 = Date.now();
  const candidates = db.searchHybrid(queryVector, {
    queryText: query,
    topK: Math.max(o.candidatePool, topK),
    minScore: 0,
    serviceFilter: params.serviceFilter,
    severityFilter: params.severityFilter,
  });
  const searchLatencyMs = Date.now() - t1;

  const t2 = Date.now();
  const terms = weightQueryTerms(query, coverage);
  const totalMass = terms.reduce((s, t) => s + t.weight, 0) || 1;

  let relevance: number[];
  if (o.rerank && candidates.length > 0) {
    relevance = await reranker.score(
      query,
      candidates.map((c) => c.chunk.text)
    );
  } else {
    // Without the cross-encoder, fall back to the fused score scaled to a logit-like range.
    relevance = candidates.map((c) => c.score * 10);
  }
  const order = candidates.map((_, i) => i).sort((a, b) => relevance[b] - relevance[a]);
  const best = order[0];
  const bestRel = best !== undefined ? relevance[best] : -Infinity;

  const clauses = o.clauseRelevance && o.rerank ? splitClauses(query).filter((c) => c !== query.trim()) : [];
  const clauseTerms = clauses.map((c) => new Set(contentTerms(c)));
  /** Best relevance of candidate idx to any clause that mentions one of `wanted` terms (or any clause). */
  const clauseSupport = async (idx: number, wanted?: Set<string>): Promise<number> => {
    let bestScore = -Infinity;
    for (let i = 0; i < clauses.length; i++) {
      if (wanted && ![...wanted].some((t) => clauseTerms[i].has(t))) continue;
      const [v] = await reranker.score(clauses[i], [candidates[idx].chunk.text]);
      bestScore = Math.max(bestScore, v);
    }
    return bestScore;
  };

  const base = {
    normalizedQuery: correction.corrections.length ? query : undefined,
    subQueries: clauses.length ? clauses : undefined,
    queryEmbeddingPreview: queryVector.slice(0, 8),
    embeddingDimensions: queryVector.length,
    embeddingLatencyMs,
    searchLatencyMs,
    extractedKeywords: terms
      .slice()
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 8)
      .map((t) => t.term),
  };

  let rescuedByClause = '';
  if (best !== undefined && o.abstain && bestRel < o.abstainBelow && clauses.length) {
    // A multi-part question can be answerable clause by clause even if no chunk matches it as a whole.
    for (const idx of order.slice(0, 5)) {
      const v = await clauseSupport(idx);
      if (v >= o.abstainBelow) {
        rescuedByClause = ` (gate lifted: ${candidates[idx].chunk.docId} answers a clause with relevance ${v.toFixed(2)})`;
        break;
      }
    }
  }

  if (best === undefined || (o.abstain && bestRel < o.abstainBelow && !rescuedByClause)) {
    return {
      ...base,
      retrievedChunks: [],
      outOfDomainBlocked: best !== undefined,
      rerankLatencyMs: Date.now() - t2,
      rerankNotes:
        best === undefined
          ? 'No candidates.'
          : `Abstained: best cross-encoder relevance ${bestRel.toFixed(2)} < ${o.abstainBelow} (no runbook in the KB answers this question).`,
    };
  }

  const picked: Array<{ idx: number; reason: string }> = [{ idx: best, reason: 'highest cross-encoder relevance' }];
  if (!o.adaptive) {
    for (const idx of order.slice(1)) {
      if (picked.length >= topK) break;
      picked.push({ idx, reason: 'fixed top-K fill' });
    }
  } else {
    let covered = coveredTerms(candidates[best].chunk.chunkId, terms, coverage);
    for (const idx of order.slice(1)) {
      if (picked.length >= topK) break;
      const rel = relevance[idx];
      const nearTop = rel >= bestRel - o.nearTopMargin;
      let reason = '';
      if (nearTop) {
        reason = `near-top relevance (${rel.toFixed(2)} vs ${bestRel.toFixed(2)})`;
      } else if (o.coverageCompletion) {
        const own = coveredTerms(candidates[idx].chunk.chunkId, terms, coverage);
        const fresh = new Set([...own].filter((t) => !covered.has(t)));
        const gain = massOf(terms, fresh) / totalMass;
        if (gain >= o.minCoverageGain) {
          const aspects = `${[...fresh].join(', ')} (+${(gain * 100).toFixed(0)}% of query weight)`;
          if (rel >= o.coverageFloor) {
            reason = `covers unanswered query aspects: ${aspects}`;
          } else if (clauses.length) {
            const support = await clauseSupport(idx, fresh);
            if (support >= o.clauseFloor) {
              reason = `answers an unanswered clause (relevance ${support.toFixed(2)}): ${aspects}`;
            }
          }
        }
      }
      if (reason) {
        picked.push({ idx, reason });
        covered = new Set([...covered, ...coveredTerms(candidates[idx].chunk.chunkId, terms, coverage)]);
      }
    }
  }

  const retrievedChunks: SearchResult[] = picked.map(({ idx, reason }) => ({
    ...candidates[idx],
    score: o.rerank ? sigmoid(relevance[idx]) : candidates[idx].score,
    rerankScore: o.rerank ? relevance[idx] : undefined,
    rerankReason: reason,
  }));
  const docs = new Set(retrievedChunks.map((r) => r.chunk.docId));
  return {
    ...base,
    retrievedChunks,
    outOfDomainBlocked: false,
    rerankLatencyMs: Date.now() - t2,
    rerankNotes: `Selected ${retrievedChunks.length}/${topK} chunks from ${docs.size} document(s) out of ${candidates.length} candidates${rescuedByClause}.${correction.corrections.length ? ` Query normalised: ${correction.corrections.join(', ')}.` : ''}`,
  };
}
