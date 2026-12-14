import { getGeminiClient, withRetry } from './geminiClient.ts';

/**
 * Embeddings client with two interchangeable backends:
 *
 * - `local` (default): `Xenova/bge-small-en-v1.5` (384-d) run in-process with @huggingface/transformers.
 * - `gemini`: Google `gemini-embedding-2` via @google/genai (needs GEMINI_API_KEY).
 *   Offline, deterministic and free, which makes it the default backend for the automated
 *   evaluation suite (`npm run eval`). On first use the model is downloaded from the
 *   Hugging Face Hub; set LOCAL_MODEL_PATH to a directory that contains
 *   `Xenova/bge-small-en-v1.5/{config.json,tokenizer.json,onnx/model.onnx}` to run fully offline.
 *
 * Select the backend with EMBEDDING_PROVIDER=local|gemini (default: local, the configuration
 * measured in RAG_IMPROVEMENT_REPORT.md).
 */
export type EmbeddingProviderName = 'gemini' | 'local';

export const GEMINI_EMBEDDING_MODEL = 'gemini-embedding-2';
export const LOCAL_EMBEDDING_MODEL = process.env.LOCAL_EMBEDDING_MODEL?.trim() || 'Xenova/bge-small-en-v1.5';
/** Kept for backwards compatibility with older imports. */
export const EMBEDDING_MODEL = GEMINI_EMBEDDING_MODEL;

/** BGE retrieval models expect this instruction in front of short search queries (not documents). */
const BGE_QUERY_INSTRUCTION = 'Represent this sentence for searching relevant passages: ';

function l2Normalize(vector: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vector.length; i++) {
    sumSq += vector[i] * vector[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return vector;
  return vector.map((v) => v / norm);
}

export interface Embedder {
  readonly provider: EmbeddingProviderName;
  readonly model: string;
  /** Embed passages / chunks for indexing. */
  embedDocuments(texts: string[]): Promise<number[][]>;
  /** Embed user search queries. */
  embedQueries(texts: string[]): Promise<number[][]>;
}

class GeminiEmbedder implements Embedder {
  public readonly provider = 'gemini' as const;
  public readonly model = GEMINI_EMBEDDING_MODEL;

  private async embedMany(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const ai = getGeminiClient();
    const CONCURRENCY = 5;
    const allVectors: number[][] = new Array(texts.length);

    for (let i = 0; i < texts.length; i += CONCURRENCY) {
      const batch = texts.slice(i, i + CONCURRENCY);
      const batchVectors = await Promise.all(
        batch.map(async (text) => {
          const response = await withRetry(() =>
            ai.models.embedContent({
              model: this.model,
              contents: text,
            })
          );
          const values = response.embeddings?.[0]?.values ?? [];
          if (values.length === 0) {
            throw new Error(`Received empty embedding vector from ${this.model}.`);
          }
          return l2Normalize(values);
        })
      );
      for (let j = 0; j < batchVectors.length; j++) {
        allVectors[i + j] = batchVectors[j];
      }
    }
    return allVectors;
  }

  embedDocuments(texts: string[]): Promise<number[][]> {
    return this.embedMany(texts);
  }

  embedQueries(texts: string[]): Promise<number[][]> {
    return this.embedMany(texts);
  }
}

type FeatureExtractor = (
  texts: string[],
  options: { pooling: 'cls' | 'mean'; normalize: boolean }
) => Promise<{ tolist(): number[][] }>;

class LocalEmbedder implements Embedder {
  public readonly provider = 'local' as const;
  public readonly model = LOCAL_EMBEDDING_MODEL;
  private extractorPromise: Promise<FeatureExtractor> | null = null;

  private async getExtractor(): Promise<FeatureExtractor> {
    if (!this.extractorPromise) {
      this.extractorPromise = (async () => {
        const transformers = await import('@huggingface/transformers');
        const localPath = process.env.LOCAL_MODEL_PATH?.trim();
        if (localPath) {
          transformers.env.localModelPath = localPath;
          transformers.env.allowRemoteModels = false;
        }
        const dtype = (process.env.LOCAL_EMBEDDING_DTYPE?.trim() || 'fp32') as 'fp32';
        const extractor = await transformers.pipeline('feature-extraction', this.model, { dtype });
        return extractor as unknown as FeatureExtractor;
      })();
    }
    return this.extractorPromise;
  }

  private async embedMany(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const extractor = await this.getExtractor();
    const BATCH = 16;
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH) {
      // BGE models use the [CLS] vector; sentence-transformers MiniLM models use mean pooling.
      const pooling = /bge/i.test(this.model) ? 'cls' : 'mean';
      const tensor = await extractor(texts.slice(i, i + BATCH), { pooling, normalize: true });
      out.push(...tensor.tolist());
    }
    return out;
  }

  embedDocuments(texts: string[]): Promise<number[][]> {
    return this.embedMany(texts);
  }

  embedQueries(texts: string[]): Promise<number[][]> {
    const usesBgeInstruction = /bge/i.test(this.model);
    return this.embedMany(usesBgeInstruction ? texts.map((t) => BGE_QUERY_INSTRUCTION + t) : texts);
  }
}

export function resolveProviderName(raw?: string): EmbeddingProviderName {
  return (raw ?? process.env.EMBEDDING_PROVIDER ?? 'local').trim().toLowerCase() === 'gemini'
    ? 'gemini'
    : 'local';
}

export function createEmbedder(provider: EmbeddingProviderName = resolveProviderName()): Embedder {
  return provider === 'local' ? new LocalEmbedder() : new GeminiEmbedder();
}

/**
 * Application-wide embeddings client (backend chosen by EMBEDDING_PROVIDER).
 * `embedText` / `embedBatch` are kept for the existing ingestion and API code paths.
 */
export class EmbeddingsClient implements Embedder {
  private readonly impl: Embedder;

  constructor(provider: EmbeddingProviderName = resolveProviderName()) {
    this.impl = createEmbedder(provider);
  }

  get provider(): EmbeddingProviderName {
    return this.impl.provider;
  }

  get model(): string {
    return this.impl.model;
  }

  embedDocuments(texts: string[]): Promise<number[][]> {
    return this.impl.embedDocuments(texts);
  }

  embedQueries(texts: string[]): Promise<number[][]> {
    return this.impl.embedQueries(texts);
  }

  /** Embed a single search query. */
  async embedText(text: string): Promise<number[]> {
    const [vector] = await this.impl.embedQueries([text]);
    return vector;
  }

  /** Embed documents / chunks for indexing. */
  embedBatch(texts: string[]): Promise<number[][]> {
    return this.impl.embedDocuments(texts);
  }
}

export const embeddingsClient = new EmbeddingsClient();
