/**
 * Local cross-encoder reranker (`Xenova/ms-marco-MiniLM-L-6-v2`, 22M params, ONNX on CPU).
 *
 * Unlike the bi-encoder used for first-stage retrieval, a cross-encoder reads the query and the
 * chunk together and returns a relevance logit with a meaningful magnitude. The `selective`
 * retrieval mode uses that magnitude to decide HOW MANY chunks to pass to the generator and
 * whether to pass any at all.
 *
 * The model is downloaded from the Hugging Face Hub on first use; set LOCAL_MODEL_PATH to a
 * directory containing `Xenova/ms-marco-MiniLM-L-6-v2/{config.json,tokenizer.json,onnx/model.onnx}`
 * to run fully offline. Results are cached per (query, chunk text) for the lifetime of the process.
 */
export const RERANKER_MODEL = process.env.RERANKER_MODEL?.trim() || 'Xenova/ms-marco-MiniLM-L-6-v2';

export interface Reranker {
  readonly model: string;
  /** Relevance logits, one per passage (higher = more relevant). */
  score(query: string, passages: string[]): Promise<number[]>;
}

type Tok = (
  a: string[],
  o: { text_pair: string[]; padding: boolean; truncation: boolean; max_length?: number }
) => Record<string, unknown>;
type Model = (inputs: Record<string, unknown>) => Promise<{ logits: { data: Float32Array | number[] } }>;

class LocalCrossEncoder implements Reranker {
  public readonly model = RERANKER_MODEL;
  private loading: Promise<{ tokenizer: Tok; model: Model }> | null = null;
  private cache = new Map<string, number>();

  private load() {
    if (!this.loading) {
      this.loading = (async () => {
        const t = await import('@huggingface/transformers');
        const localPath = process.env.LOCAL_MODEL_PATH?.trim();
        if (localPath) {
          t.env.localModelPath = localPath;
          t.env.allowRemoteModels = false;
        }
        const tokenizer = (await t.AutoTokenizer.from_pretrained(this.model)) as unknown as Tok;
        const model = (await t.AutoModelForSequenceClassification.from_pretrained(this.model, {
          dtype: 'fp32',
        })) as unknown as Model;
        return { tokenizer, model };
      })();
    }
    return this.loading;
  }

  async score(query: string, passages: string[]): Promise<number[]> {
    const out: number[] = new Array(passages.length);
    const todo: number[] = [];
    passages.forEach((p, i) => {
      const hit = this.cache.get(`${query}\u0000${p}`);
      if (hit !== undefined) out[i] = hit;
      else todo.push(i);
    });
    if (todo.length > 0) {
      const { tokenizer, model } = await this.load();
      const BATCH = 8;
      for (let s = 0; s < todo.length; s += BATCH) {
        const idx = todo.slice(s, s + BATCH);
        const inputs = tokenizer(
          idx.map(() => query),
          { text_pair: idx.map((i) => passages[i]), padding: true, truncation: true, max_length: 512 }
        );
        const { logits } = await model(inputs);
        idx.forEach((pi, j) => {
          const v = Math.fround(Number(logits.data[j]));
          out[pi] = v;
          this.cache.set(`${query}\u0000${passages[pi]}`, v);
        });
      }
    }
    return out;
  }
}

let shared: Reranker | null = null;

export function getReranker(): Reranker {
  if (!shared) shared = new LocalCrossEncoder();
  return shared;
}
