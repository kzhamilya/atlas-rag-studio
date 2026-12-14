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

export interface VectorChunkSummary {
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
  embeddingModel: string;
  indexedAt: string;
  embeddingPreview: number[];
  dimensions: number;
}

export interface SearchResult {
  chunk: VectorChunkSummary;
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

export interface EvalMetricBlock {
  ccc: number;
  cer: number;
  siblingContamination: number;
  contextPrecision: number;
  hit1: number;
  falseAbstention: number;
  oodAbstention: number;
  avgChunks: number;
  p95LatencyMs: number;
  nInDomain: number;
  nOod: number;
}

export interface EvalSummary {
  label: string;
  generatedAt: string;
  embedding: { provider: string; model: string };
  corpusDocuments: number;
  benchmark: { cases: number; dev: number; test: number };
  reference: string;
  conditions: Array<{ id: string; label: string }>;
  systems: Array<{
    id: string;
    label: string;
    description: string;
    test: EvalMetricBlock;
    dev: EvalMetricBlock;
    byCategory: Record<string, { n: number; ccc: number; cer: number; ood: number }>;
    byCondition: Record<string, { ccc: number; cer: number; ood: number }>;
    vsReference?: {
      cccRelLift: number;
      cccRelLiftCI: [number, number];
      cccAbsDiffCI: [number, number];
      mcnemarP: number | null;
      cerAbsDiff: number;
    };
  }>;
}
