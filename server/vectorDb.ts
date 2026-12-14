import fs from 'fs';
import path from 'path';
import { Bm25Index } from './bm25.ts';
import {
  ChunkingStrategy,
  SearchResult,
  VectorChunk,
  VectorDbStats,
  VectorStoreFile,
} from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const VECTOR_STORE_PATH = path.resolve(DATA_DIR, 'vector_store.json');

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export interface VectorSearchOptions {
  topK?: number;
  minScore?: number;
  serviceFilter?: string;
  severityFilter?: string;
}

export interface HybridSearchOptions extends VectorSearchOptions {
  queryText: string;
  denseWeight?: number;
  bm25Weight?: number;
  rrfK?: number;
}

/**
 * Local Persistent Vector + BM25 Hybrid Database
 * Supports:
 * - Pure Dense Cosine Similarity (`search`)
 * - Hybrid Dense + BM25 Reciprocal Rank Fusion (`searchHybrid`)
 */
export class LocalVectorDatabase {
  private store: VectorStoreFile;
  private bm25: Bm25Index;

  constructor(
    private readonly filePath: string = VECTOR_STORE_PATH,
    options: { loadFromDisk?: boolean } = {}
  ) {
    this.store =
      options.loadFromDisk === false ? LocalVectorDatabase.emptyStore() : this.loadFromDisk();
    this.bm25 = new Bm25Index();
    this.rebuildBm25();
  }

  /** In-memory database that never touches disk (used by the evaluation harness). */
  public static inMemory(
    chunks: VectorChunk[],
    embeddingModel: string,
    chunkingStrategy: ChunkingStrategy
  ): LocalVectorDatabase {
    const db = new LocalVectorDatabase(path.resolve(DATA_DIR, '.in-memory.json'), {
      loadFromDisk: false,
    });
    db.replaceAll(chunks, embeddingModel, chunkingStrategy, false);
    return db;
  }

  private static emptyStore(): VectorStoreFile {
    return {
      version: 2,
      embeddingModel: 'gemini-embedding-2',
      chunkingStrategy: 'structured',
      dimensions: 0,
      lastIndexedAt: '',
      chunks: [],
    };
  }

  public getSourceFingerprint(): string | undefined {
    return this.store.sourceFingerprint;
  }

  public setSourceFingerprint(fingerprint: string, persist = true): void {
    this.store.sourceFingerprint = fingerprint;
    if (persist) this.saveToDisk();
  }

  /** All chunks currently indexed (read-only use). */
  public getAllChunks(): VectorChunk[] {
    return this.store.chunks;
  }

  /** Raw BM25 search over the current chunk index. */
  public bm25Search(queryText: string, topK = 50): Array<{ id: string; score: number }> {
    return this.bm25.search(queryText, undefined, topK);
  }

  private ensureDirectory(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  private loadFromDisk(): VectorStoreFile {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as VectorStoreFile;
        if (Array.isArray(parsed.chunks)) {
          return parsed;
        }
      }
    } catch (err) {
      console.error('Failed to read vector store file, initializing empty store:', err);
    }
    return LocalVectorDatabase.emptyStore();
  }

  private rebuildBm25(): void {
    this.bm25.rebuild(
      this.store.chunks.map((c) => ({
        id: c.chunkId,
        text: c.text,
        docId: c.docId,
        tags: c.tags,
        service: c.service,
      }))
    );
  }

  private saveToDisk(): void {
    this.ensureDirectory();
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.store), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  public reload(): void {
    this.store = this.loadFromDisk();
    this.rebuildBm25();
  }

  public replaceAll(
    chunks: VectorChunk[],
    embeddingModel: string,
    chunkingStrategy: ChunkingStrategy = 'structured',
    persist = true
  ): void {
    const dimensions = chunks[0]?.embedding.length ?? 0;
    this.store = {
      version: 2,
      embeddingModel,
      chunkingStrategy,
      dimensions,
      lastIndexedAt: new Date().toISOString(),
      chunks,
    };
    this.rebuildBm25();
    if (persist) {
      this.saveToDisk();
    }
  }

  public upsertDocumentChunks(docId: string, newChunks: VectorChunk[]): void {
    const remaining = this.store.chunks.filter((c) => c.docId !== docId);
    const merged = [...remaining, ...newChunks];
    this.store = {
      version: 2,
      embeddingModel: newChunks[0]?.embeddingModel ?? this.store.embeddingModel,
      chunkingStrategy: this.store.chunkingStrategy ?? 'structured',
      dimensions: newChunks[0]?.embedding.length ?? this.store.dimensions,
      lastIndexedAt: new Date().toISOString(),
      chunks: merged,
    };
    this.rebuildBm25();
    this.saveToDisk();
  }

  public deleteDocumentChunks(docId: string): number {
    const before = this.store.chunks.length;
    const remaining = this.store.chunks.filter((c) => c.docId !== docId);
    const removed = before - remaining.length;
    if (removed > 0) {
      this.store.chunks = remaining;
      this.store.lastIndexedAt = new Date().toISOString();
      this.rebuildBm25();
      this.saveToDisk();
    }
    return removed;
  }

  private filterCandidates(options: VectorSearchOptions): VectorChunk[] {
    const serviceFilter = options.serviceFilter?.trim();
    const severityFilter = options.severityFilter?.trim();

    return this.store.chunks.filter((chunk) => {
      if (serviceFilter && serviceFilter !== 'ALL' && chunk.service !== serviceFilter) {
        return false;
      }
      if (severityFilter && severityFilter !== 'ALL' && chunk.severity !== severityFilter) {
        return false;
      }
      return true;
    });
  }

  private toChunkSummary(chunk: VectorChunk): SearchResult['chunk'] {
    const { embedding, ...rest } = chunk;
    return {
      ...rest,
      embeddingPreview: embedding.slice(0, 8),
      dimensions: embedding.length,
    };
  }

  /**
   * Pure Dense Cosine Similarity Search (Baseline v0).
   */
  public search(queryVector: number[], options: VectorSearchOptions = {}): SearchResult[] {
    const topK = Math.max(1, Math.min(25, options.topK ?? 4));
    const minScore = options.minScore ?? 0.25;
    const candidates = this.filterCandidates(options);

    return candidates
      .map((chunk) => {
        const score = cosineSimilarity(queryVector, chunk.embedding);
        return {
          score,
          denseScore: score,
          chunk: this.toChunkSummary(chunk),
        };
      })
      .filter((item) => item.score >= minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }

  /**
   * Hybrid Dense + BM25 Reciprocal Rank Fusion (RRF) Search (Iteration 1).
   */
  public searchHybrid(
    queryVector: number[],
    options: HybridSearchOptions
  ): SearchResult[] {
    const topK = Math.max(1, Math.min(25, options.topK ?? 4));
    const minScore = options.minScore ?? 0.25;
    const denseWeight = options.denseWeight ?? 0.55;
    const bm25Weight = options.bm25Weight ?? 0.45;
    const rrfK = options.rrfK ?? 12;

    const candidates = this.filterCandidates(options);
    if (candidates.length === 0) return [];

    const allowedIds = new Set(candidates.map((c) => c.chunkId));
    const chunkMap = new Map(candidates.map((c) => [c.chunkId, c]));

    // 1. Dense ranking
    const denseRanked = candidates
      .map((c) => ({
        id: c.chunkId,
        score: cosineSimilarity(queryVector, c.embedding),
      }))
      .sort((a, b) => b.score - a.score);

    const denseScoreMap = new Map(denseRanked.map((d) => [d.id, d.score]));
    const denseRankMap = new Map(denseRanked.map((d, idx) => [d.id, idx + 1]));

    // 2. BM25 lexical ranking
    const bm25Ranked = this.bm25.search(options.queryText, allowedIds, candidates.length);
    const bm25ScoreMap = new Map(bm25Ranked.map((d) => [d.id, d.score]));
    const bm25RankMap = new Map(bm25Ranked.map((d, idx) => [d.id, idx + 1]));

    // 3. Reciprocal Rank Fusion
    const maxPossibleRrf = denseWeight / (rrfK + 1) + bm25Weight / (rrfK + 1);
    const fused: SearchResult[] = [];

    for (const c of candidates) {
      const dScore = denseScoreMap.get(c.chunkId) ?? 0;
      const bScore = bm25ScoreMap.get(c.chunkId) ?? 0;

      // Filter out completely irrelevant noise unless BM25 strongly matched an exact code
      if (dScore < minScore && bScore < 2.0) continue;

      const dRank = denseRankMap.get(c.chunkId) ?? candidates.length;
      const bRank = bm25RankMap.get(c.chunkId);

      const dContrib = denseWeight / (rrfK + dRank);
      const bContrib = bRank !== undefined ? bm25Weight / (rrfK + bRank) : 0;
      const rawRrf = dContrib + bContrib;
      const normalizedScore = Math.min(0.999, rawRrf / maxPossibleRrf);

      const chunk = chunkMap.get(c.chunkId)!;
      fused.push({
        score: normalizedScore,
        denseScore: dScore,
        bm25Score: bScore,
        rrfScore: rawRrf,
        chunk: this.toChunkSummary(chunk),
      });
    }

    return fused.sort((a, b) => b.score - a.score).slice(0, topK);
  }

  public listChunks(filter?: { service?: string; query?: string }): Array<
    Omit<VectorChunk, 'embedding'> & {
      embeddingPreview: number[];
      dimensions: number;
    }
  > {
    const q = filter?.query?.trim().toLowerCase() ?? '';
    const svc = filter?.service?.trim() ?? '';

    return this.store.chunks
      .filter((c) => {
        if (svc && svc !== 'ALL' && c.service !== svc) return false;
        if (q) {
          const hay = `${c.docId} ${c.title} ${c.service} ${c.section ?? ''} ${c.text} ${c.tags.join(' ')}`.toLowerCase();
          return hay.includes(q);
        }
        return true;
      })
      .map((c) => this.toChunkSummary(c));
  }

  public getStats(): VectorDbStats {
    const docIds = new Set(this.store.chunks.map((c) => c.docId));
    const services = Array.from(new Set(this.store.chunks.map((c) => c.service))).sort();
    let storageBytes = 0;
    if (fs.existsSync(this.filePath)) {
      storageBytes = fs.statSync(this.filePath).size;
    }

    return {
      totalDocuments: docIds.size,
      totalChunks: this.store.chunks.length,
      dimensions: this.store.dimensions,
      embeddingModel: this.store.embeddingModel,
      chunkingStrategy: this.store.chunkingStrategy ?? 'fixed',
      lastIndexedAt: this.store.lastIndexedAt || null,
      storageBytes,
      services,
    };
  }
}

export const vectorDb = new LocalVectorDatabase();
