import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Embedder } from '../../server/embeddingsClient.ts';

/**
 * Disk-backed cache around any Embedder. Vectors are stored as base64 Float32 arrays keyed by
 * sha1(kind + model + text), so re-running the evaluation matrix only embeds new texts.
 * The cache is a pure speed-up: values are bit-identical to a fresh float32 computation.
 */
export class CachedEmbedder implements Embedder {
  private cache: Record<string, string> = {};
  private dirty = false;
  private readonly file: string;
  public misses = 0;
  public hits = 0;

  constructor(private readonly inner: Embedder, cacheDir: string) {
    const slug = inner.model.replace(/[^a-zA-Z0-9.-]+/g, '_');
    this.file = path.resolve(cacheDir, `embeddings-${slug}.json`);
    if (fs.existsSync(this.file)) {
      this.cache = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    }
  }

  get provider() {
    return this.inner.provider;
  }

  get model() {
    return this.inner.model;
  }

  private key(kind: 'doc' | 'query', text: string): string {
    return crypto.createHash('sha1').update(`${kind}\n${this.inner.model}\n${text}`).digest('hex');
  }

  private static encode(v: number[]): string {
    return Buffer.from(new Float32Array(v).buffer).toString('base64');
  }

  private static decode(s: string): number[] {
    const buf = Buffer.from(s, 'base64');
    return Array.from(new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4));
  }

  private async embed(kind: 'doc' | 'query', texts: string[]): Promise<number[][]> {
    const out: number[][] = new Array(texts.length);
    const missingIdx: number[] = [];
    texts.forEach((t, i) => {
      const hit = this.cache[this.key(kind, t)];
      if (hit) {
        out[i] = CachedEmbedder.decode(hit);
        this.hits++;
      } else {
        missingIdx.push(i);
      }
    });
    if (missingIdx.length > 0) {
      const missingTexts = missingIdx.map((i) => texts[i]);
      const vectors =
        kind === 'doc'
          ? await this.inner.embedDocuments(missingTexts)
          : await this.inner.embedQueries(missingTexts);
      missingIdx.forEach((idx, j) => {
        // Round-trip through float32 so cached and fresh runs are identical.
        const enc = CachedEmbedder.encode(vectors[j]);
        this.cache[this.key(kind, texts[idx])] = enc;
        out[idx] = CachedEmbedder.decode(enc);
      });
      this.misses += missingIdx.length;
      this.dirty = true;
    }
    return out;
  }

  embedDocuments(texts: string[]): Promise<number[][]> {
    return this.embed('doc', texts);
  }

  embedQueries(texts: string[]): Promise<number[][]> {
    return this.embed('query', texts);
  }

  flush(): void {
    if (!this.dirty) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.cache));
    this.dirty = false;
  }
}
