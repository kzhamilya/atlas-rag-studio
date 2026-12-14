import fs from 'fs';
import path from 'path';
import { BenchmarkCase, Category, cleanAndComplete, pairedCompare, summarize } from '../eval/harness/metrics.ts';
import { getRun, RunResult, splitOf } from '../eval/harness/report.ts';
import { runEvaluation } from '../eval/runEval.ts';
import { embeddingsClient } from './embeddingsClient.ts';

const ROOT = process.cwd();
const BENCHMARK_PATH = path.resolve(ROOT, 'data', 'eval_benchmark.json');
const REPORT_PATH = path.resolve(ROOT, 'RAG_IMPROVEMENT_REPORT.md');
const RESULTS_DIR = path.resolve(ROOT, 'eval', 'results');

export function loadEvalBenchmark(): BenchmarkCase[] {
  return JSON.parse(fs.readFileSync(BENCHMARK_PATH, 'utf8')) as BenchmarkCase[];
}

export function loadReportMarkdown(): string {
  if (!fs.existsSync(REPORT_PATH)) {
    return '# RAG Improvement Report\n\nRun `npm run eval` to produce measurement runs.';
  }
  return fs.readFileSync(REPORT_PATH, 'utf8');
}

export interface MetricBlock {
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
    test: MetricBlock;
    dev: MetricBlock;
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

function block(r: RunResult, systemId: string, split: 'dev' | 'test'): MetricBlock {
  const o = splitOf(getRun(r, systemId, 'primary'), split);
  const s = summarize(o);
  const ind = o.filter((x) => x.inDomain);
  return {
    ccc: s.ccc,
    cer: s.cer,
    siblingContamination: s.siblingContamination,
    contextPrecision: s.contextPrecision,
    hit1: s.hit1,
    falseAbstention: s.falseAbstention,
    oodAbstention: s.oodAbstention,
    avgChunks: ind.reduce((a, x) => a + x.retrievedChunkIds.length, 0) / Math.max(1, ind.length),
    p95LatencyMs: s.p95LatencyMs,
    nInDomain: s.nInDomain,
    nOod: s.nOod,
  };
}

export function summarizeRun(r: RunResult): EvalSummary {
  const reference = r.reference && r.systems.some((s) => s.id === r.reference) ? r.reference : r.systems[0].id;
  const refTest = splitOf(getRun(r, reference, 'primary'), 'test').filter((o) => o.inDomain);
  const cats: Category[] = [
    'exact_identifier',
    'symptom_paraphrase',
    'entity_disambiguation',
    'multi_doc',
    'policy_lookup',
    'out_of_domain',
  ];
  return {
    label: r.label,
    generatedAt: r.generatedAt,
    embedding: r.embedding,
    corpusDocuments: r.corpus.documents,
    benchmark: { cases: r.benchmark.cases, dev: r.benchmark.dev, test: r.benchmark.test },
    reference,
    conditions: r.conditions.map((c) => ({ id: c.id, label: c.label })),
    systems: r.systems.map((sys) => {
      const testAll = splitOf(getRun(r, sys.id, 'primary'), 'test');
      const byCategory: EvalSummary['systems'][number]['byCategory'] = {};
      for (const cat of cats) {
        const o = testAll.filter((x) => x.category === cat);
        const s = summarize(o);
        byCategory[cat] = { n: o.length, ccc: s.ccc, cer: s.cer, ood: s.oodAbstention };
      }
      const byCondition: EvalSummary['systems'][number]['byCondition'] = {};
      for (const c of r.conditions) {
        const o = splitOf(getRun(r, sys.id, c.id), 'test');
        if (!o.length) continue;
        const s = summarize(o);
        byCondition[c.id] = { ccc: s.ccc, cer: s.cer, ood: s.oodAbstention };
      }
      let vsReference: EvalSummary['systems'][number]['vsReference'];
      if (sys.id !== reference) {
        const byId = new Map(testAll.map((o) => [o.id, o]));
        const pairs = refTest.filter((o) => byId.has(o.id));
        const ccc = pairedCompare(pairs.map(cleanAndComplete), pairs.map((o) => cleanAndComplete(byId.get(o.id)!)), true);
        const cer = pairedCompare(pairs.map((o) => o.complete!), pairs.map((o) => byId.get(o.id)!.complete!), true);
        vsReference = {
          cccRelLift: ccc.relLift,
          cccRelLiftCI: ccc.relLiftCI,
          cccAbsDiffCI: ccc.absDiffCI,
          mcnemarP: ccc.mcnemarP,
          cerAbsDiff: cer.absDiff,
        };
      }
      return {
        id: sys.id,
        label: sys.label,
        description: sys.description,
        test: block(r, sys.id, 'test'),
        dev: block(r, sys.id, 'dev'),
        byCategory,
        byCondition,
        vsReference,
      };
    }),
  };
}

/** Latest committed full evaluation run (eval/results/iterations.json by default). */
export function loadEvalSummary(label = 'iterations'): EvalSummary | null {
  const file = path.resolve(RESULTS_DIR, `${label}.json`);
  if (!fs.existsSync(file)) return null;
  return summarizeRun(JSON.parse(fs.readFileSync(file, 'utf8')) as RunResult);
}

/**
 * Quick re-measurement from the UI: primary condition only, reference vs final system,
 * using the application's configured embedding backend.
 */
export async function runQuickEvaluation(): Promise<EvalSummary> {
  const result = await runEvaluation({
    systemIds: ['v1-hybrid', 'v3-selective'],
    provider: embeddingsClient.provider,
    label: 'ui-latest',
    conditionIds: ['primary'],
    referenceId: 'v1-hybrid',
  });
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  fs.writeFileSync(path.resolve(RESULTS_DIR, 'ui-latest.json'), JSON.stringify(result));
  return summarizeRun(result);
}
