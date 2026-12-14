export type SeverityLevel = 'SEV-1' | 'SEV-2' | 'SEV-3' | 'STANDARD';

export type RagMode = 'baseline' | 'hybrid' | 'advanced' | 'selective';
export type ChunkingStrategy = 'fixed' | 'structured';
export type QueryComplexity =
  | 'single_fact'
  | 'symptom_paraphrase'
  | 'discontiguous_multi_fact'
  | 'out_of_domain';

export interface SourceDocument {
  id: string;
  title: string;
  service: string;
  severity: SeverityLevel;
  owner: string;
  tags: string[];
  lastUpdated: string;
  content: string;
}

export interface VectorChunk {
  chunkId: string;
  docId: string;
  title: string;
  service: string;
  severity: SeverityLevel;
  owner: string;
  tags: string[];
  section?: string;
  chunkIndex: number;
  totalChunks: number;
  text: string;
  charCount: number;
  embedding: number[];
  embeddingModel: string;
  indexedAt: string;
}

export interface VectorStoreFile {
  version: number;
  embeddingModel: string;
  chunkingStrategy?: ChunkingStrategy;
  dimensions: number;
  lastIndexedAt: string;
  /** sha256 prefix of data/source_documents.json at indexing time (detects stale stores). */
  sourceFingerprint?: string;
  chunks: VectorChunk[];
}

export interface SearchResult {
  chunk: Omit<VectorChunk, 'embedding'> & {
    embeddingPreview: number[];
    dimensions: number;
  };
  score: number;
  denseScore?: number;
  bm25Score?: number;
  rrfScore?: number;
  /** Cross-encoder relevance logit (selective mode). */
  rerankScore?: number;
  matchedSubQueries?: string[];
  rerankReason?: string;
}

export interface VectorDbStats {
  totalDocuments: number;
  totalChunks: number;
  dimensions: number;
  embeddingModel: string;
  chunkingStrategy: ChunkingStrategy;
  lastIndexedAt: string | null;
  storageBytes: number;
  services: string[];
}

export interface RagQueryTrace {
  query: string;
  mode: RagMode;
  embeddingDimensions: number;
  queryEmbeddingPreview: number[];
  embeddingLatencyMs: number;
  searchLatencyMs: number;
  rerankLatencyMs: number;
  llmLatencyMs: number;
  topK: number;
  minScore: number;
  complexity?: QueryComplexity;
  subQueries?: string[];
  /** Query after typo normalisation (selective mode, only when it changed). */
  normalizedQuery?: string;
  extractedKeywords?: string[];
  outOfDomainBlocked?: boolean;
  rerankNotes?: string;
  assembledPrompt: string;
  retrievedChunks: SearchResult[];
}

export interface RagQueryResponse {
  ragAnswer: string;
  directAnswer?: string;
  directLatencyMs?: number;
  trace: RagQueryTrace;
}

export interface EvalBenchmarkCase {
  id: string;
  category:
    | 'single_fact_exact_code'
    | 'symptom_paraphrase'
    | 'discontiguous_multi_fact'
    | 'out_of_domain';
  complexity: string;
  query: string;
  expectedDocIds: string[];
  expectedFacts: string[];
  topK: number;
  notes: string;
}

export interface EvalCaseResult {
  id: string;
  category: EvalBenchmarkCase['category'];
  query: string;
  expectedDocIds: string[];
  retrievedDocIds: string[];
  retrievedChunkIds: string[];
  docRecallAtK: number;
  mrr: number;
  contextPrecision: number;
  factCoverage: number;
  exactPass: boolean;
  matchedFacts: string[];
  missedFacts: string[];
  negativeRejectionPass: boolean | null;
  latencyMs: number;
  subQueries?: string[];
  detectedComplexity?: QueryComplexity;
}

export interface EvalModeSummary {
  mode: RagMode;
  chunkingStrategy: ChunkingStrategy;
  label: string;
  totalCases: number;
  inDomainCases: number;
  outOfDomainCases: number;
  avgDocRecallAtK: number;
  avgMrr: number;
  avgContextPrecision: number;
  avgFactCoverage: number;
  negativeRejectionRate: number;
  overallPassRate: number;
  avgLatencyMs: number;
  byCategory: Record<
    string,
    {
      count: number;
      avgDocRecallAtK: number;
      avgMrr: number;
      avgFactCoverage: number;
      passRate: number;
    }
  >;
  cases: EvalCaseResult[];
}
