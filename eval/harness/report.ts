import {
  bootstrapMeanCI,
  CaseOutcome,
  Category,
  cleanAndComplete,
  pairedCompare,
  summarize,
} from './metrics.ts';
import { SystemConfig } from './systems.ts';

export interface ConditionRun {
  systemId: string;
  conditionId: string;
  outcomes: CaseOutcome[];
}

export interface RunResult {
  label: string;
  generatedAt: string;
  embedding: { provider: string; model: string };
  corpus: { documents: number; coreDocuments: number; hash: string };
  benchmark: { cases: number; dev: number; test: number; hash: string };
  systems: SystemConfig[];
  conditions: Array<{ id: string; label: string; kb: string; topK: number; noiseSeed: number | null }>;
  reference?: string;
  determinismOk: boolean | null;
  runs: ConditionRun[];
}

export const CATEGORY_LABELS: Record<Category, string> = {
  exact_identifier: 'Exact identifier',
  symptom_paraphrase: 'Symptom paraphrase',
  entity_disambiguation: 'Entity disambiguation',
  multi_doc: 'Multi-document',
  policy_lookup: 'Policy lookup (long docs)',
  out_of_domain: 'Out-of-domain',
};

export const pct = (v: number, d = 1) => (Number.isFinite(v) ? `${(v * 100).toFixed(d)}%` : '—');
const signedPct = (v: number, d = 1) => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${(v * 100).toFixed(d)}%` : '∞');
const pp = (v: number) => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)} pp` : '—');

export function getRun(r: RunResult, systemId: string, conditionId: string): CaseOutcome[] {
  return r.runs.find((x) => x.systemId === systemId && x.conditionId === conditionId)?.outcomes ?? [];
}

export function splitOf(outcomes: CaseOutcome[], split: 'dev' | 'test' | 'all'): CaseOutcome[] {
  return split === 'all' ? outcomes : outcomes.filter((o) => o.split === split);
}

function headlineTable(r: RunResult, split: 'dev' | 'test'): string {
  const rows = r.systems.map((s) => {
    const o = splitOf(getRun(r, s.id, 'primary'), split);
    const ind = o.filter((x) => x.inDomain);
    const sm = summarize(o);
    const cccCI = bootstrapMeanCI(ind.map(cleanAndComplete));
    const cerCI = bootstrapMeanCI(ind.map((x) => x.complete!));
    const avgChunks = ind.reduce((a, x) => a + x.retrievedChunkIds.length, 0) / Math.max(1, ind.length);
    return `| ${s.label} | **${pct(sm.ccc)}** [${pct(cccCI[0], 0)}–${pct(cccCI[1], 0)}] | ${pct(sm.cer)} [${pct(cerCI[0], 0)}–${pct(cerCI[1], 0)}] | ${pct(sm.siblingContamination)} | ${pct(sm.contextPrecision)} | ${pct(sm.evidenceRecall)} | ${pct(sm.hit1)} | ${pct(sm.mrr)} | ${pct(sm.falseAbstention)} | ${pct(sm.oodAbstention)} | ${avgChunks.toFixed(2)} | ${Math.round(sm.avgContextChars)} |`;
  });
  const n = summarize(splitOf(getRun(r, r.systems[0]?.id, 'primary'), split));
  return [
    `Split: **${split}** · in-domain n=${n.nInDomain} · out-of-domain n=${n.nOod} · questions with sibling runbooks n=${n.nSiblingEligible}`,
    '',
    '| System | **CCC@3** primary [95% CI] | CER@3 guardrail [95% CI] | Sibling contamination ↓ | Context precision | Evidence recall | Hit@1 | MRR | False abstention ↓ | OOD abstention ↑ | Avg chunks | Avg context chars |',
    '| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |',
    ...rows,
    '',
    '_Latency is not shown here because the harness caches model calls; see `npm run latency` (eval/results/latency.md) for cold-call retrieval latency._',
  ].join('\n');
}

function comparisonTable(r: RunResult, split: 'dev' | 'test', referenceId?: string): string {
  if (r.systems.length < 2) return '_Only one system in this run._';
  const ref = r.systems.find((s) => s.id === referenceId) ?? r.systems[0];
  const refAll = splitOf(getRun(r, ref.id, 'primary'), split);
  const refO = refAll.filter((o) => o.inDomain);
  const rows: string[] = [];
  for (const s of r.systems.filter((x) => x.id !== ref.id)) {
    const candAll = splitOf(getRun(r, s.id, 'primary'), split);
    const byId = new Map(candAll.map((o) => [o.id, o]));
    const pairs = refO.filter((o) => byId.has(o.id));
    const ccc = pairedCompare(pairs.map(cleanAndComplete), pairs.map((o) => cleanAndComplete(byId.get(o.id)!)), true);
    const cer = pairedCompare(pairs.map((o) => o.complete!), pairs.map((o) => byId.get(o.id)!.complete!), true);
    rows.push(
      `| ${s.label} | ${pct(ccc.baseline)} → **${pct(ccc.candidate)}** | ${pp(ccc.absDiff)} [${pp(ccc.absDiffCI[0])}, ${pp(ccc.absDiffCI[1])}] | **${signedPct(ccc.relLift)}** [${signedPct(ccc.relLiftCI[0])}, ${signedPct(ccc.relLiftCI[1])}] | ${pct(ccc.probRelLiftAtLeast30, 0)} | ${ccc.wins} / ${ccc.losses} | ${ccc.mcnemarP!.toExponential(1)} | ${pp(cer.absDiff)} [${pp(cer.absDiffCI[0])}, ${pp(cer.absDiffCI[1])}] |`
    );
  }
  return [
    `Paired comparison against **${ref.label}** · split: **${split}** · paired bootstrap over the same questions (4,000 resamples) · McNemar exact test on per-question CCC outcomes.`,
    '',
    '| Candidate | CCC@3 | Δ CCC [95% CI] | Relative lift [95% CI] | P(lift ≥ 30%) | Wins / losses | McNemar p | Δ CER@3 (guardrail) [95% CI] |',
    '| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |',
    ...rows,
  ].join('\n');
}

function categoryTable(r: RunResult, split: 'dev' | 'test'): string {
  const cats = Object.keys(CATEGORY_LABELS) as Category[];
  const header = `| Category | n | ${r.systems.map((s) => `\`${s.id}\``).join(' | ')} |`;
  const sep = `| :--- | :---: | ${r.systems.map(() => ':---:').join(' | ')} |`;
  const rows = cats.map((cat) => {
    const vals = r.systems.map((s) => {
      const o = splitOf(getRun(r, s.id, 'primary'), split).filter((x) => x.category === cat);
      const sm = summarize(o);
      if (cat === 'out_of_domain') return `${pct(sm.oodAbstention, 0)} abstained`;
      return `${pct(sm.ccc, 0)} / ${pct(sm.cer, 0)}`;
    });
    const n = splitOf(getRun(r, r.systems[0].id, 'primary'), split).filter((x) => x.category === cat).length;
    return `| ${CATEGORY_LABELS[cat]} | ${n} | ${vals.join(' | ')} |`;
  });
  return [`CCC@3 / CER@3 per question category (out-of-domain row: abstention rate) · split: **${split}**`, '', header, sep, ...rows].join('\n');
}

function conditionTable(r: RunResult, split: 'dev' | 'test'): string {
  const header = `| Condition | ${r.systems.map((s) => `\`${s.id}\``).join(' | ')} |`;
  const sep = `| :--- | ${r.systems.map(() => ':---:').join(' | ')} |`;
  const rows = r.conditions.map((c) => {
    const vals = r.systems.map((s) => {
      const sm = summarize(splitOf(getRun(r, s.id, c.id), split));
      return `${pct(sm.ccc)} · ${pct(sm.cer)} · ${pct(sm.oodAbstention, 0)}`;
    });
    return `| ${c.label} | ${vals.join(' | ')} |`;
  });
  return [`CCC@K · CER@K · OOD abstention under each operational condition · split: **${split}**`, '', header, sep, ...rows].join('\n');
}

function fluctuationTable(r: RunResult, split: 'dev' | 'test'): string {
  const noisy = r.conditions.filter((c) => c.noiseSeed !== null).map((c) => c.id);
  if (!noisy.length) return '';
  const rows = r.systems.map((s) => {
    const vals = noisy.map((id) => summarize(splitOf(getRun(r, s.id, id), split)).ccc);
    const m = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, vals.length - 1));
    const clean = summarize(splitOf(getRun(r, s.id, 'primary'), split)).ccc;
    return `| \`${s.id}\` | ${pct(clean)} | ${vals.map((x) => pct(x)).join(' / ')} | ${pct(m)} ± ${pct(sd)} | ${pp(m - clean)} |`;
  });
  return [
    `Noise-seed fluctuation of CCC@3 · split: **${split}** · run-to-run determinism on re-run of the primary condition: **${r.determinismOk === null ? 'n/a' : r.determinismOk ? 'identical retrievals' : 'DIFFERENT retrievals'}**`,
    '',
    '| System | Clean | Noisy seeds 1 / 2 / 3 | Noisy mean ± sd | Δ vs clean |',
    '| :--- | :---: | :---: | :---: | :---: |',
    ...rows,
  ].join('\n');
}

function failureList(r: RunResult, systemId: string, split: 'dev' | 'test', limit = 40): string {
  const o = splitOf(getRun(r, systemId, 'primary'), split).filter(
    (x) => (x.inDomain && cleanAndComplete(x) === 0) || (!x.inDomain && x.oodAbstained === 0)
  );
  if (!o.length) return `_No failures for ${systemId} on ${split}._`;
  const rows = o.slice(0, limit).map((x) =>
    x.inDomain
      ? `| \`${x.id}\` | ${x.category} | ${x.complete ? '—' : x.missedFacts.map((f) => `\`${f}\``).join(', ')} | ${x.siblingContaminated ? 'yes' : 'no'} | ${x.retrievedDocIds.join(', ') || '(abstained)'} |`
      : `| \`${x.id}\` | out_of_domain | (should abstain) | — | ${x.retrievedDocIds.join(', ')} |`
  );
  return [
    `Questions that are not clean-and-complete for **${systemId}** · split: **${split}** (${o.length} total)`,
    '',
    '| Case | Category | Missing evidence | Sibling runbook in context | Retrieved docs (ranked) |',
    '| :--- | :--- | :--- | :---: | :--- |',
    ...rows,
  ].join('\n');
}

export function renderReport(r: RunResult, referenceId?: string): string {
  const last = r.systems[r.systems.length - 1];
  return `# Evaluation run: \`${r.label}\`

_Generated ${r.generatedAt} by \`npm run eval\` (eval/runEval.ts)._

- Embeddings: **${r.embedding.provider}** \`${r.embedding.model}\`
- Corpus: ${r.corpus.documents} documents (${r.corpus.coreDocuments} original core docs) · sha256 \`${r.corpus.hash}\`
- Benchmark: ${r.benchmark.cases} questions (dev ${r.benchmark.dev} / held-out test ${r.benchmark.test}) · sha256 \`${r.benchmark.hash}\`
- Systems: ${r.systems.map((s) => `\`${s.id}\``).join(', ')}

Metric definitions (in-domain questions unless stated):
- **CCC@K — Clean & Complete Context rate (primary):** the top-K context contains *every* gold fact **and** no runbook of a sibling service (same runbook template, different service).
- **CER@K — Complete-Evidence Rate (guardrail):** every gold fact is present, regardless of what else is in the context.
- **Sibling contamination:** share of questions whose context contains a sibling-service runbook (only questions whose gold runbook has siblings).
- **Context precision:** share of returned chunks that belong to a gold document. **False abstention:** in-domain questions answered with an empty context. **OOD abstention:** out-of-domain questions answered with an empty context.

## 1. Primary condition — held-out test split

${headlineTable(r, 'test')}

${comparisonTable(r, 'test', referenceId)}

## 2. Primary condition — dev split (used for tuning)

${headlineTable(r, 'dev')}

${comparisonTable(r, 'dev', referenceId)}

## 3. Question categories

${categoryTable(r, 'test')}

## 4. Operational conditions

${conditionTable(r, 'test')}

${fluctuationTable(r, 'test')}

## 5. Failure analysis (dev split only — the test split is not inspected for tuning)

${failureList(r, last.id, 'dev')}
`;
}
