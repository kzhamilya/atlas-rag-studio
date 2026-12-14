import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createEmbedder, resolveProviderName } from '../server/embeddingsClient.ts';
import { SourceDocument } from '../server/types.ts';
import { CachedEmbedder } from './harness/embeddingCache.ts';
import { CachedReranker } from './harness/rerankCache.ts';
import { getReranker } from '../server/rerankerClient.ts';
import { BenchmarkCase, CaseOutcome, cleanAndComplete, scoreCase } from './harness/metrics.ts';
import { caseSeed, perturbQuery } from './harness/perturb.ts';
import { renderReport, RunResult, ConditionRun } from './harness/report.ts';
import { buildIndex, runSystem, SYSTEMS } from './harness/systems.ts';

/**
 * Atlas RAG automated evaluation suite.
 *
 *   npm run eval                                   # default systems, local embeddings
 *   npm run eval -- --systems=v1-hybrid,v3-entity  # choose systems (first = reference)
 *   npm run eval -- --provider=gemini              # production embedding model (needs GEMINI_API_KEY)
 *   npm run eval -- --label=iteration-2            # names the output files in eval/results/
 *
 * Operational conditions measured for every system:
 *   primary   full 41-doc KB, context budget K=3, clean queries   (target condition)
 *   K=1, K=5  tighter / looser context budgets
 *   noisy#1-3 seeded "on-call typing" perturbations (typos, abbreviations, no punctuation)
 *   core-KB   original 10-doc KB (shows how quality changes as the KB grows)
 * plus a repeat of the primary condition to measure run-to-run fluctuation.
 */

const ROOT = process.cwd();

export const DEFAULT_SYSTEMS =
  'v0-dense-fixed,v0b-dense-structured,v1-hybrid,v3a-rerank-fixedK,v3b-adaptive,v3c-adaptive-coverage,v3d-gate,v3e-normalize,v3-selective';

function arg(name: string, fallback?: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

function sha(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex').slice(0, 12);
}

export interface ConditionSpec {
  id: string;
  label: string;
  kb: 'full' | 'core';
  topK: number;
  noiseSeed: number | null;
}

export const CONDITIONS: ConditionSpec[] = [
  { id: 'primary', label: 'Full KB · K=3 · clean', kb: 'full', topK: 3, noiseSeed: null },
  { id: 'k1', label: 'Full KB · K=1 · clean', kb: 'full', topK: 1, noiseSeed: null },
  { id: 'k5', label: 'Full KB · K=5 · clean', kb: 'full', topK: 5, noiseSeed: null },
  { id: 'noisy1', label: 'Full KB · K=3 · noisy (seed 1)', kb: 'full', topK: 3, noiseSeed: 1 },
  { id: 'noisy2', label: 'Full KB · K=3 · noisy (seed 2)', kb: 'full', topK: 3, noiseSeed: 2 },
  { id: 'noisy3', label: 'Full KB · K=3 · noisy (seed 3)', kb: 'full', topK: 3, noiseSeed: 3 },
  { id: 'coreKB', label: 'Core 10-doc KB · K=3 · clean', kb: 'core', topK: 3, noiseSeed: null },
];

/** Label integrity: every gold fact must occur verbatim (case-insensitive) in one of its gold documents. */
export function validateBenchmark(benchmark: BenchmarkCase[], docs: SourceDocument[]): void {
  const text = new Map(
    docs.map((d) => [d.id, `${d.title} ${d.service} ${d.owner} ${d.tags.join(' ')}\n${d.content}`.toLowerCase()])
  );
  const problems: string[] = [];
  for (const c of benchmark) {
    for (const d of c.expectedDocIds) if (!text.has(d)) problems.push(`${c.id}: unknown document ${d}`);
    for (const f of c.expectedFacts) {
      if (!c.expectedDocIds.some((d) => text.get(d)?.includes(f.toLowerCase()))) {
        problems.push(`${c.id}: fact "${f}" not found in gold documents ${c.expectedDocIds.join(', ')}`);
      }
    }
  }
  if (problems.length) throw new Error(`Benchmark label check failed:\n${problems.join('\n')}`);
}

export async function runEvaluation(options: {
  systemIds: string[];
  provider: 'gemini' | 'local';
  label: string;
  conditionIds?: string[];
  referenceId?: string;
  /** Restrict the run to one split (e.g. dev-only development runs). */
  split?: 'dev' | 'test';
  log?: (msg: string) => void;
}): Promise<RunResult> {
  const log = options.log ?? (() => {});
  const docs: SourceDocument[] = JSON.parse(fs.readFileSync(path.resolve(ROOT, 'data/source_documents.json'), 'utf8'));
  const fullBenchmark: BenchmarkCase[] = JSON.parse(fs.readFileSync(path.resolve(ROOT, 'data/eval_benchmark.json'), 'utf8'));
  const benchmark = options.split ? fullBenchmark.filter((c) => c.split === options.split) : fullBenchmark;
  const meta: Record<string, { family: string; tier: string }> = JSON.parse(
    fs.readFileSync(path.resolve(ROOT, 'eval/corpus_meta.json'), 'utf8')
  );
  const familyOf = Object.fromEntries(Object.entries(meta).map(([k, v]) => [k, v.family]));
  validateBenchmark(fullBenchmark, docs);
  const coreDocs = docs.filter((d) => meta[d.id]?.tier === 'core');

  const embedder = new CachedEmbedder(createEmbedder(options.provider), path.resolve(ROOT, 'eval/.cache'));
  const reranker = new CachedReranker(getReranker(), path.resolve(ROOT, 'eval/.cache'));
  const conditions = CONDITIONS.filter((c) => !options.conditionIds || options.conditionIds.includes(c.id));
  const runs: ConditionRun[] = [];
  let determinismOk: boolean | null = null;

  for (const systemId of options.systemIds) {
    const system = SYSTEMS[systemId];
    if (!system) throw new Error(`Unknown system "${systemId}". Known: ${Object.keys(SYSTEMS).join(', ')}`);
    if (system.requiresLlm && !process.env.GEMINI_API_KEY?.trim()) {
      log(`Skipping ${systemId}: requires GEMINI_API_KEY (online LLM planner).`);
      continue;
    }

    for (const cond of conditions) {
      const kbDocs = cond.kb === 'core' ? coreDocs : docs;
      const db = await buildIndex(kbDocs, system.chunking, cond.kb, embedder);
      const cases = benchmark.filter((c) => cond.kb === 'full' || c.kbTier === 'core' || c.kbTier === 'any');
      const outcomes: CaseOutcome[] = [];
      for (const c of cases) {
        const query = cond.noiseSeed === null ? c.query : perturbQuery(c.query, caseSeed(c.id, cond.noiseSeed));
        const res = await runSystem(system, db, query, cond.topK, embedder, reranker);
        const o = scoreCase(c, res.items, res.latencyMs, familyOf, res.notes);
        o.query = query;
        outcomes.push(o);
      }
      runs.push({ systemId, conditionId: cond.id, outcomes });
      const ind = outcomes.filter((o) => o.inDomain && o.split === (options.split ?? 'test'));
      const cer = ind.reduce((s, o) => s + (o.complete ?? 0), 0) / Math.max(1, ind.length);
      const ccc = ind.reduce((s, o) => s + cleanAndComplete(o), 0) / Math.max(1, ind.length);
      log(`${systemId.padEnd(24)} ${cond.id.padEnd(7)} ${options.split ?? 'test'} CCC=${(ccc * 100).toFixed(1)}% CER=${(cer * 100).toFixed(1)}% (n=${ind.length})`);
      embedder.flush();
      reranker.flush();
    }

    // Run-to-run fluctuation: repeat the primary condition and compare every retrieved list.
    const primary = runs.find((r) => r.systemId === systemId && r.conditionId === 'primary');
    if (primary) {
      const db = await buildIndex(docs, system.chunking, 'full', embedder);
      let same = true;
      for (const o of primary.outcomes) {
        const c = benchmark.find((b) => b.id === o.id)!;
        const res = await runSystem(system, db, c.query, 3, embedder, reranker);
        if (res.items.map((i) => i.chunkId).join('|') !== o.retrievedChunkIds.join('|')) same = false;
      }
      determinismOk = (determinismOk ?? true) && same;
      log(`${systemId.padEnd(24)} repeat  identical retrieval on re-run: ${same}`);
    }
  }
  embedder.flush();

  const corpusHash = sha(JSON.stringify(docs));
  const benchmarkHash = sha(JSON.stringify(benchmark));
  return {
    label: options.label,
    generatedAt: new Date().toISOString(),
    embedding: { provider: embedder.provider, model: embedder.model },
    corpus: { documents: docs.length, coreDocuments: coreDocs.length, hash: corpusHash },
    benchmark: {
      cases: benchmark.length,
      dev: benchmark.filter((b) => b.split === 'dev').length,
      test: benchmark.filter((b) => b.split === 'test').length,
      hash: benchmarkHash,
    },
    systems: options.systemIds.filter((id) => runs.some((r) => r.systemId === id)).map((id) => SYSTEMS[id]),
    conditions: conditions,
    reference: options.referenceId,
    determinismOk,
    runs,
  };
}

async function main() {
  const provider = resolveProviderName(arg('provider', 'local'));
  const systemIds = (arg('systems', DEFAULT_SYSTEMS) ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const label = arg('label', 'latest')!;
  const conditionIds = arg('conditions')?.split(',');
  const split = arg('split') as 'dev' | 'test' | undefined;
  console.log(`Atlas RAG evaluation · provider=${provider} · systems=${systemIds.join(', ')} · label=${label}`);

  const referenceId = arg('reference', systemIds.includes('v1-hybrid') ? 'v1-hybrid' : systemIds[0]);
  const result = await runEvaluation({ systemIds, provider, label, conditionIds, referenceId, split, log: (m) => console.log(m) });
  const outDir = path.resolve(ROOT, 'eval/results');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.resolve(outDir, `${label}.json`), JSON.stringify(result, null, 1));
  fs.writeFileSync(path.resolve(outDir, `${label}.md`), renderReport(result, referenceId));
  console.log(`\nWrote eval/results/${label}.json and eval/results/${label}.md`);
}

const isCli = process.argv[1] && path.resolve(process.argv[1]).endsWith(path.join('eval', 'runEval.ts'));
if (isCli) {
  main().catch((err) => {
    console.error('Evaluation failed:', err instanceof Error ? err.stack : err);
    process.exit(1);
  });
}
