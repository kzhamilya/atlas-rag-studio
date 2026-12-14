import fs from 'fs';
import path from 'path';
import { createEmbedder, resolveProviderName } from '../server/embeddingsClient.ts';
import { SELECTIVE_DEFAULTS } from '../server/selectiveRetrieval.ts';
import { CachedEmbedder } from './harness/embeddingCache.ts';
import { CachedReranker } from './harness/rerankCache.ts';
import { getReranker } from '../server/rerankerClient.ts';
import { BenchmarkCase, scoreCase, summarize } from './harness/metrics.ts';
import { buildIndex, runSystem, SYSTEMS } from './harness/systems.ts';

/**
 * Dev-split-only parameter sweep for the selective mode (npm run tune).
 * The held-out test split is never loaded here, so thresholds cannot leak from it.
 */
const ROOT = process.cwd();
const provider = resolveProviderName(process.argv.find((a) => a.startsWith('--provider='))?.slice(11) ?? 'local');
const docs = JSON.parse(fs.readFileSync(path.resolve(ROOT, 'data/source_documents.json'), 'utf8'));
const dev: BenchmarkCase[] = JSON.parse(fs.readFileSync(path.resolve(ROOT, 'data/eval_benchmark.json'), 'utf8')).filter(
  (c: BenchmarkCase) => c.split === 'dev'
);
const meta = JSON.parse(fs.readFileSync(path.resolve(ROOT, 'eval/corpus_meta.json'), 'utf8'));
const familyOf = Object.fromEntries(Object.entries(meta).map(([k, v]: [string, any]) => [k, v.family]));
const emb = new CachedEmbedder(createEmbedder(provider), path.resolve(ROOT, 'eval/.cache'));
const db = await buildIndex(docs, 'structured', 'full', emb);
const rr = new CachedReranker(getReranker(), path.resolve(ROOT, 'eval/.cache'));

const grid = {
  nearTopMargin: [0.5, 1.0, 1.5, 2.0],
  minCoverageGain: [0.05, 0.08, 0.12, 0.16],
  coverageFloor: [-6, -8, -10],
  abstainBelow: [-3, -4, -5, -6],
};
const rows: any[] = [];
for (const nearTopMargin of grid.nearTopMargin)
  for (const minCoverageGain of grid.minCoverageGain)
    for (const coverageFloor of grid.coverageFloor)
      for (const abstainBelow of grid.abstainBelow) {
        const sys = { ...SYSTEMS['v1-hybrid'], id: 'tune', mode: 'selective' as const, selectiveOptions: { ...SELECTIVE_DEFAULTS, nearTopMargin, minCoverageGain, coverageFloor, abstainBelow } };
        const outs = [];
        for (const c of dev) {
          const r = await runSystem(sys, db, c.query, 3, emb, rr);
          outs.push(scoreCase(c, r.items, r.latencyMs, familyOf));
        }
        const s = summarize(outs);
        rows.push({ nearTopMargin, minCoverageGain, coverageFloor, abstainBelow, ccc: s.ccc, cer: s.cer, sib: s.siblingContamination, cp: s.contextPrecision, ood: s.oodAbstention, fa: s.falseAbstention, md: summarize(outs.filter((o) => o.category === 'multi_doc')).cer });
      }
fs.mkdirSync(path.resolve(ROOT, 'eval/results'), { recursive: true });
fs.writeFileSync(path.resolve(ROOT, 'eval/results/tuning-dev.json'), JSON.stringify(rows, null, 1));
emb.flush();
rr.flush();
console.log(`swept ${rows.length} configurations on ${dev.length} dev cases -> eval/results/tuning-dev.json`);
