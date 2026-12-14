import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Reranker } from '../../server/rerankerClient.ts';

/** Disk cache for cross-encoder scores keyed by sha1(model, query, passage). Pure speed-up. */
export class CachedReranker implements Reranker {
  private cache: Record<string, number> = {};
  private dirty = false;
  private readonly file: string;

  constructor(private readonly inner: Reranker, cacheDir: string) {
    this.file = path.resolve(cacheDir, `rerank-${inner.model.replace(/[^a-zA-Z0-9.-]+/g, '_')}.json`);
    if (fs.existsSync(this.file)) this.cache = JSON.parse(fs.readFileSync(this.file, 'utf8'));
  }

  get model() {
    return this.inner.model;
  }

  private key(q: string, p: string) {
    return crypto.createHash('sha1').update(`${this.inner.model}\n${q}\n${p}`).digest('hex');
  }

  async score(query: string, passages: string[]): Promise<number[]> {
    const out: number[] = new Array(passages.length);
    const missing: number[] = [];
    passages.forEach((p, i) => {
      const v = this.cache[this.key(query, p)];
      if (v === undefined) missing.push(i);
      else out[i] = v;
    });
    if (missing.length) {
      const scores = await this.inner.score(query, missing.map((i) => passages[i]));
      missing.forEach((i, j) => {
        // round-trip through float32 so cached and fresh runs are identical
        const v = Math.fround(scores[j]);
        this.cache[this.key(query, passages[i])] = v;
        out[i] = v;
      });
      this.dirty = true;
    }
    return out;
  }

  flush() {
    if (!this.dirty) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.cache));
    this.dirty = false;
  }
}
