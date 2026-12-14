# Evaluation run: `robustness-minilm`

_Generated 2026-12-14T10:36:08.924Z by `npm run eval` (eval/runEval.ts)._

- Embeddings: **local** `Xenova/all-MiniLM-L6-v2`
- Corpus: 41 documents (10 original core docs) · sha256 `00046ac3c78b`
- Benchmark: 145 questions (dev 59 / held-out test 86) · sha256 `ee7acf9e5095`
- Systems: `v1-hybrid`, `v3d-gate`, `v3-selective`

Metric definitions (in-domain questions unless stated):
- **CCC@K — Clean & Complete Context rate (primary):** the top-K context contains *every* gold fact **and** no runbook of a sibling service (same runbook template, different service).
- **CER@K — Complete-Evidence Rate (guardrail):** every gold fact is present, regardless of what else is in the context.
- **Sibling contamination:** share of questions whose context contains a sibling-service runbook (only questions whose gold runbook has siblings).
- **Context precision:** share of returned chunks that belong to a gold document. **False abstention:** in-domain questions answered with an empty context. **OOD abstention:** out-of-domain questions answered with an empty context.

## 1. Primary condition — held-out test split

Split: **test** · in-domain n=72 · out-of-domain n=14 · questions with sibling runbooks n=49

| System | **CCC@3** primary [95% CI] | CER@3 guardrail [95% CI] | Sibling contamination ↓ | Context precision | Evidence recall | Hit@1 | MRR | False abstention ↓ | OOD abstention ↑ | Avg chunks | Avg context chars |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| v1 Hybrid BM25+Dense RRF (current deterministic core) | **45.8%** [35%–57%] | 94.4% [89%–99%] | 77.6% | 46.3% | 97.9% | 90.3% | 94.9% | 0.0% | 0.0% | 3.00 | 3677 |
| Iter 4: + relevance abstention gate | **87.5%** [79%–94%] | 94.4% [89%–99%] | 10.2% | 88.7% | 97.9% | 100.0% | 100.0% | 0.0% | 85.7% | 1.51 | 1862 |
| Iter 5 (final): + clause-level relevance | **91.7%** [85%–97%] | 98.6% [96%–100%] | 10.2% | 89.1% | 99.3% | 100.0% | 100.0% | 0.0% | 85.7% | 1.56 | 1909 |

_Latency is not shown here because the harness caches model calls; see `npm run latency` (eval/results/latency.md) for cold-call retrieval latency._

Paired comparison against **v1 Hybrid BM25+Dense RRF (current deterministic core)** · split: **test** · paired bootstrap over the same questions (4,000 resamples) · McNemar exact test on per-question CCC outcomes.

| Candidate | CCC@3 | Δ CCC [95% CI] | Relative lift [95% CI] | P(lift ≥ 30%) | Wins / losses | McNemar p | Δ CER@3 (guardrail) [95% CI] |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Iter 4: + relevance abstention gate | 45.8% → **87.5%** | +41.7 pp [+29.2 pp, +54.2 pp] | **+90.9%** [+52.6%, +152.0%] | 100% | 32 / 2 | 6.9e-8 | +0.0 pp [-4.2 pp, +4.2 pp] |
| Iter 5 (final): + clause-level relevance | 45.8% → **91.7%** | +45.8 pp [+33.3 pp, +58.3 pp] | **+100.0%** [+60.0%, +166.7%] | 100% | 35 / 2 | 1.0e-8 | +4.2 pp [-1.4 pp, +11.1 pp] |

## 2. Primary condition — dev split (used for tuning)

Split: **dev** · in-domain n=50 · out-of-domain n=9 · questions with sibling runbooks n=35

| System | **CCC@3** primary [95% CI] | CER@3 guardrail [95% CI] | Sibling contamination ↓ | Context precision | Evidence recall | Hit@1 | MRR | False abstention ↓ | OOD abstention ↑ | Avg chunks | Avg context chars |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| v1 Hybrid BM25+Dense RRF (current deterministic core) | **60.0%** [46%–74%] | 96.0% [90%–100%] | 54.3% | 46.7% | 98.3% | 96.0% | 98.0% | 0.0% | 0.0% | 3.00 | 3596 |
| Iter 4: + relevance abstention gate | **88.0%** [78%–96%] | 98.0% [94%–100%] | 14.3% | 85.0% | 99.0% | 94.0% | 97.0% | 0.0% | 88.9% | 1.62 | 1972 |
| Iter 5 (final): + clause-level relevance | **90.0%** [80%–98%] | 100.0% [100%–100%] | 14.3% | 85.3% | 100.0% | 94.0% | 97.0% | 0.0% | 88.9% | 1.64 | 2003 |

_Latency is not shown here because the harness caches model calls; see `npm run latency` (eval/results/latency.md) for cold-call retrieval latency._

Paired comparison against **v1 Hybrid BM25+Dense RRF (current deterministic core)** · split: **dev** · paired bootstrap over the same questions (4,000 resamples) · McNemar exact test on per-question CCC outcomes.

| Candidate | CCC@3 | Δ CCC [95% CI] | Relative lift [95% CI] | P(lift ≥ 30%) | Wins / losses | McNemar p | Δ CER@3 (guardrail) [95% CI] |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Iter 4: + relevance abstention gate | 60.0% → **88.0%** | +28.0 pp [+14.0 pp, +44.0 pp] | **+46.7%** [+18.9%, +91.7%] | 86% | 16 / 2 | 1.3e-3 | +2.0 pp [-4.0 pp, +10.0 pp] |
| Iter 5 (final): + clause-level relevance | 60.0% → **90.0%** | +30.0 pp [+16.0 pp, +44.0 pp] | **+50.0%** [+23.1%, +95.5%] | 91% | 16 / 1 | 2.7e-4 | +4.0 pp [+0.0 pp, +10.0 pp] |

## 3. Question categories

CCC@3 / CER@3 per question category (out-of-domain row: abstention rate) · split: **test**

| Category | n | `v1-hybrid` | `v3d-gate` | `v3-selective` |
| :--- | :---: | :---: | :---: | :---: |
| Exact identifier | 16 | 38% / 100% | 81% / 100% | 81% / 100% |
| Symptom paraphrase | 16 | 50% / 100% | 100% / 100% | 100% / 100% |
| Entity disambiguation | 14 | 29% / 100% | 93% / 100% | 93% / 100% |
| Multi-document | 18 | 39% / 78% | 72% / 78% | 89% / 94% |
| Policy lookup (long docs) | 8 | 100% / 100% | 100% / 100% | 100% / 100% |
| Out-of-domain | 14 | 0% abstained | 86% abstained | 86% abstained |

## 4. Operational conditions

CCC@K · CER@K · OOD abstention under each operational condition · split: **test**

| Condition | `v1-hybrid` | `v3d-gate` | `v3-selective` |
| :--- | :---: | :---: | :---: |
| Full KB · K=3 · clean | 45.8% · 94.4% · 0% | 87.5% · 94.4% · 86% | 91.7% · 98.6% · 86% |
| Full KB · K=1 · clean | 69.4% · 69.4% · 0% | 76.4% · 76.4% · 86% | 76.4% · 76.4% · 86% |
| Full KB · K=5 · clean | 41.7% · 100.0% · 0% | 88.9% · 95.8% · 86% | 93.1% · 100.0% · 86% |
| Full KB · K=3 · noisy (seed 1) | 55.6% · 91.7% · 0% | 76.4% · 81.9% · 100% | 83.3% · 88.9% · 93% |
| Full KB · K=3 · noisy (seed 2) | 55.6% · 91.7% · 0% | 75.0% · 79.2% · 93% | 88.9% · 93.1% · 93% |
| Full KB · K=3 · noisy (seed 3) | 56.9% · 91.7% · 0% | 72.2% · 75.0% · 93% | 84.7% · 87.5% · 86% |
| Core 10-doc KB · K=3 · clean | 100.0% · 100.0% · 0% | 80.0% · 80.0% · 93% | 100.0% · 100.0% · 93% |

Noise-seed fluctuation of CCC@3 · split: **test** · run-to-run determinism on re-run of the primary condition: **identical retrievals**

| System | Clean | Noisy seeds 1 / 2 / 3 | Noisy mean ± sd | Δ vs clean |
| :--- | :---: | :---: | :---: | :---: |
| `v1-hybrid` | 45.8% | 55.6% / 55.6% / 56.9% | 56.0% ± 0.8% | +10.2 pp |
| `v3d-gate` | 87.5% | 76.4% / 75.0% / 72.2% | 74.5% ± 2.1% | -13.0 pp |
| `v3-selective` | 91.7% | 83.3% / 88.9% / 84.7% | 85.6% ± 2.9% | -6.0 pp |

## 5. Failure analysis (dev split only — the test split is not inspected for tuning)

Questions that are not clean-and-complete for **v3-selective** · split: **dev** (6 total)

| Case | Category | Missing evidence | Sibling runbook in context | Retrieved docs (ranked) |
| :--- | :--- | :--- | :---: | :--- |
| `Q-ED-04` | entity_disambiguation | — | yes | RB-012, RB-001 |
| `Q-ED-17` | entity_disambiguation | — | yes | RB-005, RB-027, RB-022 |
| `Q-EI-19` | exact_identifier | — | yes | RB-001, RB-013 |
| `Q-MD-10` | multi_doc | — | yes | RB-001, RB-026, RB-013 |
| `Q-OOD-11` | out_of_domain | (should abstain) | — | RB-021 |
| `EVAL-06` | symptom_paraphrase | — | yes | RB-029, RB-007, RB-024 |
