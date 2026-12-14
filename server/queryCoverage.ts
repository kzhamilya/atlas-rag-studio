import fs from 'fs';
import { tokenizeTechnicalText } from './bm25.ts';

/**
 * Query-aspect coverage model used by the `selective` retrieval mode.
 *
 * A query is reduced to its content terms (technical tokenizer, stop-words removed, light
 * stemming). Each term is weighted by its inverse document frequency over the indexed chunks,
 * so rare, discriminative terms ("cart", "ERR-CRT-5021", "ack", "sla") dominate and template
 * vocabulary shared by every runbook ("redis", "pool", "rollback") barely counts.
 *
 * A chunk "covers" a term when the term (or a one-edit typo variant of it) occurs in the chunk.
 * Coverage lets the selector ask a precise question about every extra chunk:
 * "does this chunk answer a part of the question that the chunks already selected do not?"
 */

export const STOPWORDS = new Set(
  `a about above after again against all also am an and any are aren as at be because been before being below between both but by can cannot could did do does doing don down during each few for from further get gets give had has have having he her here hers him his how i if in into is isn it its itself just let me more most my no nor not now of off on once only or other our ours out over own please same she should so some such than that the their them then there these they this those through to too under until up us very was we were what when where which while who whom why will with would you your yours tell show need want know there's what's whats how's hows dont can't cant won't wont let's lets i'm im we're were it's same right ok okay hey still again already currently today now any anyone someone something`.split(
    /\s+/
  )
);

export function stem(term: string): string {
  // Identifiers (codes, flags, paths) are never stemmed.
  if (/[\d\-_./:=#@]/.test(term)) return term;
  let t = term;
  if (t.length > 4 && t.endsWith('ies')) return t.slice(0, -3) + 'y';
  if (t.length > 4 && t.endsWith('sses')) return t.slice(0, -2);
  if (t.length > 5 && t.endsWith('ing')) t = t.slice(0, -3);
  else if (t.length > 4 && t.endsWith('ed')) t = t.slice(0, -2);
  else if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') && !t.endsWith('us')) t = t.slice(0, -1);
  return t;
}

export function contentTerms(text: string): string[] {
  const out = new Set<string>();
  for (const tok of tokenizeTechnicalText(text)) {
    if (STOPWORDS.has(tok)) continue;
    if (/^\d+$/.test(tok) && tok.length < 2) continue;
    out.add(stem(tok));
  }
  return Array.from(out);
}

/** Damerau-Levenshtein distance <= 1 (adjacent transposition, insertion, deletion, substitution). */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    let first = -1;
    let diffs = 0;
    for (let i = 0; i < la; i++) {
      if (a[i] !== b[i]) {
        diffs++;
        if (first < 0) first = i;
        if (diffs > 2) return false;
      }
    }
    if (diffs === 1) return true;
    // single adjacent transposition
    return diffs === 2 && a[first] === b[first + 1] && a[first + 1] === b[first];
  }
  const [s, l] = la < lb ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < s.length && j < l.length) {
    if (s[i] === l[j]) {
      i++;
      j++;
    } else {
      if (skipped) return false;
      skipped = true;
      j++;
    }
  }
  return true;
}

export interface CoverageIndex {
  /** Number of indexed chunks. */
  n: number;
  /** stemmed term -> number of chunks containing it */
  df: Map<string, number>;
  /** chunkId -> set of stemmed terms in that chunk */
  chunkTerms: Map<string, Set<string>>;
  /** all stemmed terms of the corpus, bucketed by length for fuzzy lookup */
  vocabByLen: Map<number, string[]>;
}

export function buildCoverageIndex(chunks: Array<{ chunkId: string; text: string }>): CoverageIndex {
  const df = new Map<string, number>();
  const chunkTerms = new Map<string, Set<string>>();
  for (const c of chunks) {
    const terms = new Set(contentTerms(c.text));
    chunkTerms.set(c.chunkId, terms);
    for (const t of terms) df.set(t, (df.get(t) ?? 0) + 1);
  }
  const vocabByLen = new Map<number, string[]>();
  for (const t of df.keys()) {
    const arr = vocabByLen.get(t.length) ?? [];
    arr.push(t);
    vocabByLen.set(t.length, arr);
  }
  return { n: chunks.length, df, chunkTerms, vocabByLen };
}

export interface WeightedTerm {
  term: string;
  /** Corpus term used for matching (the term itself, or its closest one-edit variant for typos). */
  canonical: string;
  weight: number;
  outOfVocabulary: boolean;
}

function idf(n: number, df: number): number {
  return Math.log(1 + (n - df + 0.5) / (df + 0.5));
}

/** Resolve query terms against the corpus vocabulary and weight them by IDF. */
export function weightQueryTerms(query: string, index: CoverageIndex): WeightedTerm[] {
  return contentTerms(query).map((term) => {
    let canonical = term;
    let df = index.df.get(term) ?? 0;
    if (df === 0 && term.length >= 5 && /^[a-z]+$/.test(term)) {
      // typo tolerance: map to the most frequent one-edit corpus term
      for (const len of [term.length - 1, term.length, term.length + 1]) {
        for (const cand of index.vocabByLen.get(len) ?? []) {
          const cdf = index.df.get(cand) ?? 0;
          if (cdf > df && withinOneEdit(term, cand)) {
            canonical = cand;
            df = cdf;
          }
        }
      }
    }
    return { term, canonical, weight: idf(index.n, df), outOfVocabulary: df === 0 };
  });
}

export function coveredTerms(chunkId: string, terms: WeightedTerm[], index: CoverageIndex): Set<string> {
  const set = index.chunkTerms.get(chunkId) ?? new Set<string>();
  const out = new Set<string>();
  for (const t of terms) if (set.has(t.canonical)) out.add(t.term);
  return out;
}

export function massOf(terms: WeightedTerm[], subset: Set<string>): number {
  return terms.reduce((s, t) => (subset.has(t.term) ? s + t.weight : s), 0);
}

// ---------------------------------------------------------------------------------------------
// Query normalisation against the knowledge-base vocabulary (iteration 5)
// ---------------------------------------------------------------------------------------------

export interface SurfaceVocabulary {
  freq: Map<string, number>;
  byLen: Map<number, string[]>;
}

let englishWords: Set<string> | null = null;

/** ~274k-word English list (npm `word-list`, MIT) used to tell real words from typos. */
export async function loadEnglishWords(): Promise<Set<string>> {
  if (!englishWords) {
    const { default: wordListPath } = await import('word-list');
    englishWords = new Set(fs.readFileSync(wordListPath, 'utf8').split('\n'));
  }
  return englishWords;
}

export function buildSurfaceVocabulary(texts: string[]): SurfaceVocabulary {
  const freq = new Map<string, number>();
  for (const t of texts) {
    for (const w of t.toLowerCase().match(/[a-z]+/g) ?? []) freq.set(w, (freq.get(w) ?? 0) + 1);
  }
  const byLen = new Map<number, string[]>();
  for (const w of freq.keys()) {
    const arr = byLen.get(w.length) ?? [];
    arr.push(w);
    byLen.set(w.length, arr);
  }
  return { freq, byLen };
}

/**
 * Corrects one-edit typos ("bakset" -> "basket", "depoly" -> "deploy") using only words that occur
 * in the indexed runbooks. Conservative by design: only words of >= 5 letters that are neither in the
 * KB nor in a general English word list are touched, the candidate must share the first letter and must not be a mere suffix variant (inflection), most
 * frequent candidate wins. Identifiers are untouched.
 */
export function correctQuery(
  query: string,
  vocab: SurfaceVocabulary,
  english: Set<string> = new Set()
): { text: string; corrections: string[] } {
  const corrections: string[] = [];
  const text = query.replace(/[A-Za-z]+/g, (word, offset: number, whole: string) => {
    const prev = whole[offset - 1] ?? ' ';
    const next = whole[offset + word.length] ?? ' ';
    // leave parts of identifiers alone (ERR-CRT-5021, max.poll.interval.ms, redis-pool-recycle)
    if (/[\w\-./:=#@`]/.test(prev) || /[\w\-./:=#@`]/.test(next) || /[A-Z].*[A-Z]/.test(word.slice(1))) return word;
    const w = word.toLowerCase();
    // Only non-words are corrected: real English words outside the KB ("charged", "store") are kept.
    if (w.length < 5 || vocab.freq.has(w) || STOPWORDS.has(w) || english.has(w)) return word;
    let best = '';
    let bestFreq = 0;
    for (const len of [w.length - 1, w.length, w.length + 1]) {
      for (const cand of vocab.byLen.get(len) ?? []) {
        if (cand[0] !== w[0]) continue;
        // An edit confined to the word ending is an inflection (store/storm, backs/back), not a typo.
        if (cand.startsWith(w) || w.startsWith(cand) || (cand.length === w.length && cand.slice(0, -1) === w.slice(0, -1))) continue;
        const f = vocab.freq.get(cand) ?? 0;
        if (f > bestFreq && withinOneEdit(w, cand)) {
          best = cand;
          bestFreq = f;
        }
      }
    }
    if (!best) return word;
    corrections.push(`${w}→${best}`);
    return best;
  });
  return { text, corrections };
}

/** Splits a multi-part question into clauses ("…lagging. What's the max replica count, and who gets paged…"). */
export function splitClauses(query: string): string[] {
  return query
    .split(/[?;]|\.\s|,\s+(?:and\s+)?|\s+-\s+|:\s+|\s+plus\s+|\s+and\s+(?=(?:what|which|who|how|when|where|why|is|are|can|do|does|did|should|must)\b)/i)
    .map((s) => s.trim())
    .filter((s) => s.split(/\s+/).filter((w) => /[a-z0-9]/i.test(w)).length >= 3);
}
