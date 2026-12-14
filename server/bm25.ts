export interface Bm25Document {
  id: string;
  text: string;
  docId: string;
  tags: string[];
  service: string;
}

interface IndexedPosting {
  id: string;
  tf: Map<string, number>;
  length: number;
}

/**
 * Domain-aware tokenizer for SRE / CloudOps runbooks:
 * - Preserves compound identifiers like `ERR-CHK-5039`, `RL-ORIGIN-75`, `pg_stat_replication`
 * - Also splits on delimiters (`-`, `_`, `.`, `/`, `:`) so sub-tokens match partial queries
 */
export function tokenizeTechnicalText(input: string): string[] {
  const lower = input.toLowerCase();
  const tokens: string[] = [];

  // 1. Capture exact technical identifiers / codes / flags / paths
  const rawMatches = lower.match(/[a-z0-9]+(?:[-_./:][a-z0-9]+)*/g) ?? [];
  for (const raw of rawMatches) {
    if (raw.length >= 2) {
      tokens.push(raw);
    }
    // Also index sub-parts if compound token
    const parts = raw.split(/[-_./:]+/).filter((p) => p.length >= 2);
    if (parts.length > 1) {
      for (const p of parts) {
        tokens.push(p);
      }
    }
  }

  return tokens;
}

export class Bm25Index {
  private postings: Map<string, IndexedPosting> = new Map();
  private docFreq: Map<string, number> = new Map();
  private avgDocLen = 0;
  private totalDocs = 0;

  private readonly k1 = 1.5;
  private readonly b = 0.75;

  constructor(docs: Bm25Document[] = []) {
    this.rebuild(docs);
  }

  public rebuild(docs: Bm25Document[]): void {
    this.postings.clear();
    this.docFreq.clear();
    this.totalDocs = docs.length;

    if (docs.length === 0) {
      this.avgDocLen = 0;
      return;
    }

    let totalLength = 0;

    for (const doc of docs) {
      const combined = `${doc.docId} ${doc.service} ${doc.tags.join(' ')} ${doc.text}`;
      const tokens = tokenizeTechnicalText(combined);
      const tf = new Map<string, number>();

      for (const tok of tokens) {
        tf.set(tok, (tf.get(tok) ?? 0) + 1);
      }

      for (const uniqueTok of tf.keys()) {
        this.docFreq.set(uniqueTok, (this.docFreq.get(uniqueTok) ?? 0) + 1);
      }

      this.postings.set(doc.id, {
        id: doc.id,
        tf,
        length: tokens.length,
      });

      totalLength += tokens.length;
    }

    this.avgDocLen = totalLength / docs.length;
  }

  public search(
    query: string,
    allowedIds?: Set<string>,
    topK = 20
  ): Array<{ id: string; score: number }> {
    if (this.totalDocs === 0) return [];

    const queryTokens = Array.from(new Set(tokenizeTechnicalText(query)));
    if (queryTokens.length === 0) return [];

    const results: Array<{ id: string; score: number }> = [];

    for (const [id, posting] of this.postings.entries()) {
      if (allowedIds && !allowedIds.has(id)) continue;

      let score = 0;
      for (const term of queryTokens) {
        const tf = posting.tf.get(term) ?? 0;
        if (tf === 0) continue;

        const df = this.docFreq.get(term) ?? 0;
        // Standard Okapi BM25 IDF with +1 smoothing
        const idf = Math.log(1 + (this.totalDocs - df + 0.5) / (df + 0.5));
        const norm =
          tf * (this.k1 + 1) /
          (tf + this.k1 * (1 - this.b + this.b * (posting.length / Math.max(1, this.avgDocLen))));

        // Slight boost for exact multi-segment technical codes (e.g. err-chk-5039)
        const codeBoost = /[-_.]/.test(term) && /\d/.test(term) ? 1.45 : 1.0;
        score += idf * norm * codeBoost;
      }

      if (score > 0) {
        results.push({ id, score });
      }
    }

    return results.sort((a, b) => b.score - a.score).slice(0, topK);
  }
}
