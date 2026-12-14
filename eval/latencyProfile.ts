import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { createEmbedder, resolveProviderName } from '../server/embeddingsClient.ts';
import { runRagRetrieval } from '../server/ragPipeline.ts';
import { getReranker } from '../server/rerankerClient.ts';
import { BenchmarkCase } from './harness/metrics.ts';
import { CachedEmbedder } from './harness/embeddingCache.ts';
import { buildIndex } from './harness/systems.ts';

/**
 * Cold-call retrieval latency (npm run latency).
 * The evaluation harness caches embeddings and cross-encoder scores, so its latency column is not
 * a latency measurement. This script times real model calls: query embedding + search + rerank,
 * on every 4th benchmark question, after one warm-up query per system.
 */
const ROOT = process.cwd();
const provider = resolveProviderName(process.argv.find((a) => a.startsWith('--provider='))?.slice(11) ?? 'local');
const docs = JSON.parse(fs.readFileSync(path.resolve(ROOT, 'data/source_documents.json'), 'utf8'));
const bench: BenchmarkCase[] = JSON.parse(fs.readFileSync(path.resolve(ROOT, 'data/eval_benchmark.json'), 'utf8'));
const sample = bench.filter((_, i) => i % 4 === 0);

const indexEmbedder = new CachedEmbedder(createEmbedder(provider), path.resolve(ROOT, 'eval/.cache'));
const db = await buildIndex(docs, 'structured', 'full', indexEmbedder);
const queryEmbedder = createEmbedder(provider); // uncached

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};

const rows: string[] = [];
for (const mode of ['hybrid', 'selective'] as const) {
  // warm-up (model load) excluded from timings
  await runRagRetrieval({ query: 'warm up the models', mode, topK: 3, minScore: 0.25, db, embedder: queryEmbedder, reranker: getReranker() });
  const times: number[] = [];
  const chars: number[] = [];
  for (const c of sample) {
    const t0 = performance.now();
    const out = await runRagRetrieval({ query: `${c.query} `, mode, topK: 3, minScore: 0.25, db, embedder: queryEmbedder, reranker: getReranker() });
    times.push(performance.now() - t0);
    chars.push(out.retrievedChunks.reduce((s, r) => s + r.chunk.text.length, 0));
  }
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  const avgChars = chars.reduce((a, b) => a + b, 0) / chars.length;
  rows.push(
    `| ${mode} | ${sample.length} | ${pct(times, 50).toFixed(0)} | ${pct(times, 95).toFixed(0)} | ${mean.toFixed(0)} | ${Math.round(avgChars)} | ~${Math.round(avgChars / 4)} |`
  );
  console.log(rows[rows.length - 1]);
}

const md = [
  `# Retrieval latency profile (${provider} embeddings, ${new Date().toISOString()})`,
  '',
  `Cold model calls on ${sample.length} benchmark questions, ${process.platform}/${process.arch}, ${(await import('os')).cpus().length} CPU cores. Generation time is not included.`,
  '',
  '| Mode | Questions | p50 ms | p95 ms | Mean ms | Avg context chars | ≈ context tokens |',
  '| :--- | :---: | :---: | :---: | :---: | :---: | :---: |',
  ...rows,
  '',
].join('\n');
fs.mkdirSync(path.resolve(ROOT, 'eval/results'), { recursive: true });
fs.writeFileSync(path.resolve(ROOT, 'eval/results/latency.md'), md);
console.log('Wrote eval/results/latency.md');
