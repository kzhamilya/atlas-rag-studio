import { mulberry32 } from './perturb.ts';

export type Category =
  | 'exact_identifier'
  | 'symptom_paraphrase'
  | 'entity_disambiguation'
  | 'multi_doc'
  | 'policy_lookup'
  | 'out_of_domain';

export interface BenchmarkCase {
  id: string;
  category: Category;
  split: 'dev' | 'test';
  source: 'v2' | 'legacy-v1';
  kbTier: 'core' | 'extended' | 'any';
  query: string;
  expectedDocIds: string[];
  expectedFacts: string[];
}

export interface RetrievedItem {
  chunkId: string;
  docId: string;
  text: string;
}

export interface CaseOutcome {
  id: string;
  category: Category;
  split: 'dev' | 'test';
  query: string;
  inDomain: boolean;
  retrievedChunkIds: string[];
  retrievedDocIds: string[];
  abstained: boolean;
  /** In-domain metrics (null for out-of-domain cases). */
  complete: number | null;
  evidenceRecall: number | null;
  docRecall: number | null;
  hit1: number | null;
  mrr: number | null;
  contextPrecision: number | null;
  siblingContaminated: number | null;
  contextChars: number;
  /** Out-of-domain metric (null for in-domain cases). */
  oodAbstained: number | null;
  matchedFacts: string[];
  missedFacts: string[];
  latencyMs: number;
  notes?: string;
}

/** Template families whose members are near-duplicate runbooks for different services. */
export const CONFUSABLE_FAMILIES = new Set([
  'api-redis-pool',
  'db-replica-lag',
  'kafka-lag',
  'oomkilled',
  'credential-rotation',
  'cdn-origin',
  'deploy-tooling',
]);

export function scoreCase(
  c: BenchmarkCase,
  retrieved: RetrievedItem[],
  latencyMs: number,
  familyOf: Record<string, string>,
  notes?: string
): CaseOutcome {
  const inDomain = c.expectedDocIds.length > 0;
  const retrievedDocIds: string[] = [];
  for (const r of retrieved) if (!retrievedDocIds.includes(r.docId)) retrievedDocIds.push(r.docId);
  const contextLower = retrieved.map((r) => r.text.toLowerCase()).join('\n');
  const contextChars = retrieved.reduce((s, r) => s + r.text.length, 0);
  const abstained = retrieved.length === 0;

  const base = {
    id: c.id,
    category: c.category,
    split: c.split,
    query: c.query,
    inDomain,
    retrievedChunkIds: retrieved.map((r) => r.chunkId),
    retrievedDocIds,
    abstained,
    contextChars,
    latencyMs,
    notes,
  };

  if (!inDomain) {
    return {
      ...base,
      complete: null,
      evidenceRecall: null,
      docRecall: null,
      hit1: null,
      mrr: null,
      contextPrecision: null,
      siblingContaminated: null,
      oodAbstained: abstained ? 1 : 0,
      matchedFacts: [],
      missedFacts: [],
    };
  }

  const gold = new Set(c.expectedDocIds);
  const matchedFacts = c.expectedFacts.filter((f) => contextLower.includes(f.toLowerCase()));
  const missedFacts = c.expectedFacts.filter((f) => !matchedFacts.includes(f));
  const evidenceRecall = c.expectedFacts.length ? matchedFacts.length / c.expectedFacts.length : 1;
  const docRecall = c.expectedDocIds.filter((d) => retrievedDocIds.includes(d)).length / gold.size;
  const firstGold = retrieved.findIndex((r) => gold.has(r.docId));
  const goldFamilies = new Set(
    c.expectedDocIds.map((d) => familyOf[d]).filter((f) => f && CONFUSABLE_FAMILIES.has(f))
  );
  const siblingContaminated =
    goldFamilies.size === 0
      ? null
      : retrievedDocIds.some((d) => !gold.has(d) && goldFamilies.has(familyOf[d]))
        ? 1
        : 0;

  return {
    ...base,
    complete: missedFacts.length === 0 ? 1 : 0,
    evidenceRecall,
    docRecall,
    hit1: firstGold === 0 ? 1 : 0,
    mrr: firstGold >= 0 ? 1 / (firstGold + 1) : 0,
    contextPrecision: retrieved.length
      ? retrieved.filter((r) => gold.has(r.docId)).length / retrieved.length
      : 0,
    siblingContaminated,
    oodAbstained: null,
    matchedFacts,
    missedFacts,
  };
}

/** 1 when the context holds every gold fact and no runbook of a sibling service; else 0. */
export function cleanAndComplete(o: CaseOutcome): number {
  return o.complete === 1 && o.siblingContaminated !== 1 ? 1 : 0;
}

export interface Summary {
  n: number;
  /** Clean & Complete Context rate: complete evidence AND no wrong-service sibling runbook. */
  ccc: number;
  nInDomain: number;
  nOod: number;
  cer: number;
  evidenceRecall: number;
  docRecall: number;
  hit1: number;
  mrr: number;
  contextPrecision: number;
  siblingContamination: number;
  nSiblingEligible: number;
  falseAbstention: number;
  oodAbstention: number;
  avgContextChars: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

function percentile(xs: number[], p: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx];
}

export function summarize(outcomes: CaseOutcome[]): Summary {
  const ind = outcomes.filter((o) => o.inDomain);
  const ood = outcomes.filter((o) => !o.inDomain);
  const sib = ind.filter((o) => o.siblingContaminated !== null);
  return {
    n: outcomes.length,
    nInDomain: ind.length,
    nOod: ood.length,
    ccc: mean(ind.map((o) => cleanAndComplete(o))),
    cer: mean(ind.map((o) => o.complete!)),
    evidenceRecall: mean(ind.map((o) => o.evidenceRecall!)),
    docRecall: mean(ind.map((o) => o.docRecall!)),
    hit1: mean(ind.map((o) => o.hit1!)),
    mrr: mean(ind.map((o) => o.mrr!)),
    contextPrecision: mean(ind.map((o) => o.contextPrecision!)),
    siblingContamination: mean(sib.map((o) => o.siblingContaminated!)),
    nSiblingEligible: sib.length,
    falseAbstention: mean(ind.map((o) => (o.abstained ? 1 : 0))),
    oodAbstention: mean(ood.map((o) => o.oodAbstained!)),
    avgContextChars: mean(ind.map((o) => o.contextChars)),
    p50LatencyMs: percentile(outcomes.map((o) => o.latencyMs), 50),
    p95LatencyMs: percentile(outcomes.map((o) => o.latencyMs), 95),
  };
}

/** Percentile bootstrap CI for the mean of a 0/1 or continuous vector. */
export function bootstrapMeanCI(values: number[], B = 4000, seed = 7): [number, number] {
  const rnd = mulberry32(seed);
  const n = values.length;
  const stats: number[] = [];
  for (let b = 0; b < B; b++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += values[Math.floor(rnd() * n)];
    stats.push(s / n);
  }
  stats.sort((a, b) => a - b);
  return [stats[Math.floor(0.025 * B)], stats[Math.floor(0.975 * B)]];
}

export interface PairedComparison {
  n: number;
  baseline: number;
  candidate: number;
  absDiff: number;
  relLift: number;
  absDiffCI: [number, number];
  relLiftCI: [number, number];
  /** Fraction of bootstrap resamples where relative lift >= 30%. */
  probRelLiftAtLeast30: number;
  /** Discordant pairs and exact two-sided McNemar p-value (binary metrics only). */
  wins: number;
  losses: number;
  mcnemarP: number | null;
}

function binomTwoSidedP(k: number, n: number): number {
  if (n === 0) return 1;
  // exact two-sided binomial test with p = 0.5 on min(k, n-k)
  const m = Math.min(k, n - k);
  let logC = 0;
  let tail = 0;
  for (let i = 0; i <= m; i++) {
    if (i > 0) logC += Math.log(n - i + 1) - Math.log(i);
    tail += Math.exp(logC - n * Math.log(2));
  }
  return Math.min(1, 2 * tail);
}

/** Paired bootstrap over cases (same resampled cases for both systems). */
export function pairedCompare(
  base: number[],
  cand: number[],
  binary: boolean,
  B = 4000,
  seed = 11
): PairedComparison {
  const n = base.length;
  const rnd = mulberry32(seed);
  const mb = mean(base);
  const mc = mean(cand);
  const diffs: number[] = [];
  const lifts: number[] = [];
  let atLeast30 = 0;
  for (let b = 0; b < B; b++) {
    let sb = 0;
    let sc = 0;
    for (let i = 0; i < n; i++) {
      const j = Math.floor(rnd() * n);
      sb += base[j];
      sc += cand[j];
    }
    diffs.push((sc - sb) / n);
    const lift = sb > 0 ? sc / sb - 1 : Infinity;
    lifts.push(lift);
    if (lift >= 0.3) atLeast30++;
  }
  diffs.sort((a, b) => a - b);
  lifts.sort((a, b) => a - b);
  let wins = 0;
  let losses = 0;
  for (let i = 0; i < n; i++) {
    if (cand[i] > base[i]) wins++;
    else if (cand[i] < base[i]) losses++;
  }
  return {
    n,
    baseline: mb,
    candidate: mc,
    absDiff: mc - mb,
    relLift: mb > 0 ? mc / mb - 1 : Infinity,
    absDiffCI: [diffs[Math.floor(0.025 * B)], diffs[Math.floor(0.975 * B)]],
    relLiftCI: [lifts[Math.floor(0.025 * B)], lifts[Math.floor(0.975 * B)]],
    probRelLiftAtLeast30: atLeast30 / B,
    wins,
    losses,
    mcnemarP: binary ? binomTwoSidedP(wins, wins + losses) : null,
  };
}
