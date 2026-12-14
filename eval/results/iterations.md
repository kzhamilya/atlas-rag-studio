# Evaluation run: `iterations`

_Generated 2026-12-14T10:29:23.972Z by `npm run eval` (eval/runEval.ts)._

- Embeddings: **local** `Xenova/bge-small-en-v1.5`
- Corpus: 41 documents (10 original core docs) · sha256 `00046ac3c78b`
- Benchmark: 145 questions (dev 59 / held-out test 86) · sha256 `ee7acf9e5095`
- Systems: `v0-dense-fixed`, `v0b-dense-structured`, `v1-hybrid`, `v3a-rerank-fixedK`, `v3b-adaptive`, `v3c-adaptive-coverage`, `v3d-gate`, `v3e-normalize`, `v3-selective`

Metric definitions (in-domain questions unless stated):
- **CCC@K — Clean & Complete Context rate (primary):** the top-K context contains *every* gold fact **and** no runbook of a sibling service (same runbook template, different service).
- **CER@K — Complete-Evidence Rate (guardrail):** every gold fact is present, regardless of what else is in the context.
- **Sibling contamination:** share of questions whose context contains a sibling-service runbook (only questions whose gold runbook has siblings).
- **Context precision:** share of returned chunks that belong to a gold document. **False abstention:** in-domain questions answered with an empty context. **OOD abstention:** out-of-domain questions answered with an empty context.

## 1. Primary condition — held-out test split

Split: **test** · in-domain n=72 · out-of-domain n=14 · questions with sibling runbooks n=49

| System | **CCC@3** primary [95% CI] | CER@3 guardrail [95% CI] | Sibling contamination ↓ | Context precision | Evidence recall | Hit@1 | MRR | False abstention ↓ | OOD abstention ↑ | Avg chunks | Avg context chars |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| v0 Dense (fixed 520-char chunks) | **65.3%** [54%–76%] | 81.9% [72%–90%] | 28.6% | 70.8% | 88.2% | 86.1% | 90.0% | 0.0% | 0.0% | 3.00 | 1642 |
| v0b Dense (structured chunks) | **62.5%** [51%–74%] | 93.1% [86%–99%] | 46.9% | 45.8% | 96.5% | 88.9% | 93.5% | 0.0% | 0.0% | 3.00 | 3672 |
| v1 Hybrid BM25+Dense RRF (current deterministic core) | **52.8%** [42%–64%] | 97.2% [93%–100%] | 69.4% | 46.3% | 99.1% | 94.4% | 97.2% | 0.0% | 0.0% | 3.00 | 3706 |
| Iter 1: + cross-encoder rerank (fixed K) | **41.7%** [31%–53%] | 91.7% [85%–97%] | 81.6% | 45.4% | 96.5% | 100.0% | 100.0% | 0.0% | 0.0% | 3.00 | 3729 |
| Iter 2: + adaptive K (relevance margin) | **79.2%** [69%–89%] | 81.9% [72%–90%] | 4.1% | 97.2% | 91.2% | 100.0% | 100.0% | 0.0% | 0.0% | 1.13 | 1366 |
| Iter 3: + query-coverage completion | **86.1%** [78%–94%] | 94.4% [89%–99%] | 12.2% | 87.5% | 97.9% | 100.0% | 100.0% | 0.0% | 0.0% | 1.54 | 1887 |
| Iter 4: + relevance abstention gate | **86.1%** [78%–94%] | 94.4% [89%–99%] | 12.2% | 87.5% | 97.9% | 100.0% | 100.0% | 0.0% | 85.7% | 1.54 | 1887 |
| Iter 5a: + KB-vocabulary typo correction | **86.1%** [78%–94%] | 94.4% [89%–99%] | 12.2% | 87.5% | 97.9% | 100.0% | 100.0% | 0.0% | 85.7% | 1.54 | 1887 |
| Iter 5 (final): + clause-level relevance | **90.3%** [83%–97%] | 98.6% [96%–100%] | 12.2% | 88.0% | 99.3% | 100.0% | 100.0% | 0.0% | 85.7% | 1.58 | 1934 |

_Latency is not shown here because the harness caches model calls; see `npm run latency` (eval/results/latency.md) for cold-call retrieval latency._

Paired comparison against **v1 Hybrid BM25+Dense RRF (current deterministic core)** · split: **test** · paired bootstrap over the same questions (4,000 resamples) · McNemar exact test on per-question CCC outcomes.

| Candidate | CCC@3 | Δ CCC [95% CI] | Relative lift [95% CI] | P(lift ≥ 30%) | Wins / losses | McNemar p | Δ CER@3 (guardrail) [95% CI] |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| v0 Dense (fixed 520-char chunks) | 52.8% → **65.3%** | +12.5 pp [+0.0 pp, +25.0 pp] | **+23.7%** [+0.0%, +55.9%] | 33% | 16 / 7 | 9.3e-2 | -15.3 pp [-23.6 pp, -8.3 pp] |
| v0b Dense (structured chunks) | 52.8% → **62.5%** | +9.7 pp [+0.0 pp, +20.8 pp] | **+18.4%** [+0.0%, +44.4%] | 16% | 11 / 4 | 1.2e-1 | -4.2 pp [-9.7 pp, +0.0 pp] |
| Iter 1: + cross-encoder rerank (fixed K) | 52.8% → **41.7%** | -11.1 pp [-20.8 pp, -2.8 pp] | **-21.1%** [-36.8%, -4.3%] | 0% | 2 / 10 | 3.9e-2 | -5.6 pp [-11.1 pp, -1.4 pp] |
| Iter 2: + adaptive K (relevance margin) | 52.8% → **79.2%** | +26.4 pp [+11.1 pp, +41.7 pp] | **+50.0%** [+18.2%, +96.7%] | 88% | 28 / 9 | 2.6e-3 | -15.3 pp [-23.6 pp, -6.9 pp] |
| Iter 3: + query-coverage completion | 52.8% → **86.1%** | +33.3 pp [+20.8 pp, +45.8 pp] | **+63.2%** [+34.0%, +106.7%] | 99% | 27 / 3 | 8.4e-6 | -2.8 pp [-6.9 pp, +0.0 pp] |
| Iter 4: + relevance abstention gate | 52.8% → **86.1%** | +33.3 pp [+20.8 pp, +45.8 pp] | **+63.2%** [+34.0%, +106.7%] | 99% | 27 / 3 | 8.4e-6 | -2.8 pp [-6.9 pp, +0.0 pp] |
| Iter 5a: + KB-vocabulary typo correction | 52.8% → **86.1%** | +33.3 pp [+20.8 pp, +45.8 pp] | **+63.2%** [+34.0%, +106.7%] | 99% | 27 / 3 | 8.4e-6 | -2.8 pp [-6.9 pp, +0.0 pp] |
| Iter 5 (final): + clause-level relevance | 52.8% → **90.3%** | +37.5 pp [+25.0 pp, +50.0 pp] | **+71.1%** [+40.9%, +116.7%] | 100% | 29 / 2 | 4.6e-7 | +1.4 pp [-2.8 pp, +5.6 pp] |

## 2. Primary condition — dev split (used for tuning)

Split: **dev** · in-domain n=50 · out-of-domain n=9 · questions with sibling runbooks n=35

| System | **CCC@3** primary [95% CI] | CER@3 guardrail [95% CI] | Sibling contamination ↓ | Context precision | Evidence recall | Hit@1 | MRR | False abstention ↓ | OOD abstention ↑ | Avg chunks | Avg context chars |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| v0 Dense (fixed 520-char chunks) | **58.0%** [44%–70%] | 72.0% [60%–84%] | 20.0% | 71.3% | 80.3% | 92.0% | 94.7% | 0.0% | 0.0% | 3.00 | 1578 |
| v0b Dense (structured chunks) | **66.0%** [52%–78%] | 92.0% [84%–98%] | 40.0% | 44.0% | 95.3% | 90.0% | 94.3% | 0.0% | 0.0% | 3.00 | 3538 |
| v1 Hybrid BM25+Dense RRF (current deterministic core) | **62.0%** [48%–76%] | 98.0% [94%–100%] | 54.3% | 46.0% | 99.0% | 94.0% | 97.0% | 0.0% | 0.0% | 3.00 | 3634 |
| Iter 1: + cross-encoder rerank (fixed K) | **48.0%** [34%–62%] | 94.0% [86%–100%] | 68.6% | 45.3% | 97.3% | 94.0% | 97.0% | 0.0% | 0.0% | 3.00 | 3640 |
| Iter 2: + adaptive K (relevance margin) | **76.0%** [64%–88%] | 80.0% [68%–90%] | 5.7% | 93.3% | 89.0% | 94.0% | 96.0% | 0.0% | 0.0% | 1.18 | 1426 |
| Iter 3: + query-coverage completion | **88.0%** [78%–96%] | 98.0% [94%–100%] | 14.3% | 86.0% | 99.0% | 94.0% | 97.0% | 0.0% | 0.0% | 1.60 | 1942 |
| Iter 4: + relevance abstention gate | **88.0%** [78%–96%] | 98.0% [94%–100%] | 14.3% | 86.0% | 99.0% | 94.0% | 97.0% | 0.0% | 88.9% | 1.60 | 1942 |
| Iter 5a: + KB-vocabulary typo correction | **88.0%** [78%–96%] | 98.0% [94%–100%] | 14.3% | 86.0% | 99.0% | 94.0% | 97.0% | 0.0% | 88.9% | 1.60 | 1942 |
| Iter 5 (final): + clause-level relevance | **90.0%** [80%–98%] | 100.0% [100%–100%] | 14.3% | 86.0% | 100.0% | 94.0% | 97.0% | 0.0% | 88.9% | 1.62 | 1973 |

_Latency is not shown here because the harness caches model calls; see `npm run latency` (eval/results/latency.md) for cold-call retrieval latency._

Paired comparison against **v1 Hybrid BM25+Dense RRF (current deterministic core)** · split: **dev** · paired bootstrap over the same questions (4,000 resamples) · McNemar exact test on per-question CCC outcomes.

| Candidate | CCC@3 | Δ CCC [95% CI] | Relative lift [95% CI] | P(lift ≥ 30%) | Wins / losses | McNemar p | Δ CER@3 (guardrail) [95% CI] |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| v0 Dense (fixed 520-char chunks) | 62.0% → **58.0%** | -4.0 pp [-22.0 pp, +14.0 pp] | **-6.5%** [-30.6%, +25.9%] | 2% | 9 / 11 | 8.2e-1 | -26.0 pp [-38.0 pp, -14.0 pp] |
| v0b Dense (structured chunks) | 62.0% → **66.0%** | +4.0 pp [-8.0 pp, +18.0 pp] | **+6.5%** [-13.2%, +32.1%] | 4% | 7 / 5 | 7.7e-1 | -6.0 pp [-14.0 pp, +0.0 pp] |
| Iter 1: + cross-encoder rerank (fixed K) | 62.0% → **48.0%** | -14.0 pp [-26.0 pp, -2.0 pp] | **-22.6%** [-40.0%, -3.4%] | 0% | 2 / 9 | 6.5e-2 | -4.0 pp [-12.0 pp, +4.0 pp] |
| Iter 2: + adaptive K (relevance margin) | 62.0% → **76.0%** | +14.0 pp [-4.0 pp, +32.0 pp] | **+22.6%** [-5.9%, +63.0%] | 35% | 15 / 8 | 2.1e-1 | -18.0 pp [-30.0 pp, -8.0 pp] |
| Iter 3: + query-coverage completion | 62.0% → **88.0%** | +26.0 pp [+10.0 pp, +42.0 pp] | **+41.9%** [+15.0%, +84.0%] | 78% | 16 / 3 | 4.4e-3 | +0.0 pp [-6.0 pp, +6.0 pp] |
| Iter 4: + relevance abstention gate | 62.0% → **88.0%** | +26.0 pp [+10.0 pp, +42.0 pp] | **+41.9%** [+15.0%, +84.0%] | 78% | 16 / 3 | 4.4e-3 | +0.0 pp [-6.0 pp, +6.0 pp] |
| Iter 5a: + KB-vocabulary typo correction | 62.0% → **88.0%** | +26.0 pp [+10.0 pp, +42.0 pp] | **+41.9%** [+15.0%, +84.0%] | 78% | 16 / 3 | 4.4e-3 | +0.0 pp [-6.0 pp, +6.0 pp] |
| Iter 5 (final): + clause-level relevance | 62.0% → **90.0%** | +28.0 pp [+14.0 pp, +42.0 pp] | **+45.2%** [+18.9%, +86.4%] | 85% | 16 / 2 | 1.3e-3 | +2.0 pp [+0.0 pp, +6.0 pp] |

## 3. Question categories

CCC@3 / CER@3 per question category (out-of-domain row: abstention rate) · split: **test**

| Category | n | `v0-dense-fixed` | `v0b-dense-structured` | `v1-hybrid` | `v3a-rerank-fixedK` | `v3b-adaptive` | `v3c-adaptive-coverage` | `v3d-gate` | `v3e-normalize` | `v3-selective` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Exact identifier | 16 | 56% / 75% | 63% / 94% | 50% / 100% | 38% / 100% | 94% / 100% | 81% / 100% | 81% / 100% | 81% / 100% | 81% / 100% |
| Symptom paraphrase | 16 | 75% / 100% | 50% / 100% | 44% / 100% | 44% / 100% | 100% / 100% | 100% / 100% | 100% / 100% | 100% / 100% | 100% / 100% |
| Entity disambiguation | 14 | 64% / 100% | 57% / 100% | 29% / 100% | 21% / 100% | 93% / 100% | 93% / 100% | 93% / 100% | 93% / 100% | 93% / 100% |
| Multi-document | 18 | 50% / 50% | 61% / 78% | 61% / 89% | 33% / 67% | 28% / 28% | 67% / 78% | 67% / 78% | 67% / 78% | 83% / 94% |
| Policy lookup (long docs) | 8 | 100% / 100% | 100% / 100% | 100% / 100% | 100% / 100% | 100% / 100% | 100% / 100% | 100% / 100% | 100% / 100% | 100% / 100% |
| Out-of-domain | 14 | 0% abstained | 0% abstained | 0% abstained | 0% abstained | 0% abstained | 0% abstained | 86% abstained | 86% abstained | 86% abstained |

## 4. Operational conditions

CCC@K · CER@K · OOD abstention under each operational condition · split: **test**

| Condition | `v0-dense-fixed` | `v0b-dense-structured` | `v1-hybrid` | `v3a-rerank-fixedK` | `v3b-adaptive` | `v3c-adaptive-coverage` | `v3d-gate` | `v3e-normalize` | `v3-selective` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Full KB · K=3 · clean | 65.3% · 81.9% · 0% | 62.5% · 93.1% · 0% | 52.8% · 97.2% · 0% | 41.7% · 91.7% · 0% | 79.2% · 81.9% · 0% | 86.1% · 94.4% · 0% | 86.1% · 94.4% · 86% | 86.1% · 94.4% · 86% | 90.3% · 98.6% · 86% |
| Full KB · K=1 · clean | 41.7% · 41.7% · 0% | 66.7% · 66.7% · 0% | 72.2% · 72.2% · 0% | 76.4% · 76.4% · 0% | 76.4% · 76.4% · 0% | 76.4% · 76.4% · 0% | 76.4% · 76.4% · 86% | 76.4% · 76.4% · 86% | 76.4% · 76.4% · 86% |
| Full KB · K=5 · clean | 54.2% · 90.3% · 0% | 44.4% · 98.6% · 0% | 41.7% · 100.0% · 0% | 40.3% · 95.8% · 0% | 79.2% · 81.9% · 0% | 87.5% · 95.8% · 0% | 87.5% · 95.8% · 86% | 87.5% · 95.8% · 86% | 91.7% · 100.0% · 86% |
| Full KB · K=3 · noisy (seed 1) | 62.5% · 73.6% · 0% | 65.3% · 91.7% · 0% | 55.6% · 94.4% · 0% | 44.4% · 91.7% · 0% | 76.4% · 79.2% · 0% | 88.9% · 94.4% · 0% | 76.4% · 81.9% · 100% | 83.3% · 88.9% · 100% | 83.3% · 88.9% · 93% |
| Full KB · K=3 · noisy (seed 2) | 61.1% · 73.6% · 0% | 66.7% · 91.7% · 0% | 59.7% · 95.8% · 0% | 43.1% · 90.3% · 0% | 76.4% · 77.8% · 0% | 84.7% · 88.9% · 0% | 75.0% · 79.2% · 93% | 86.1% · 90.3% · 93% | 88.9% · 93.1% · 93% |
| Full KB · K=3 · noisy (seed 3) | 56.9% · 72.2% · 0% | 52.8% · 84.7% · 0% | 59.7% · 95.8% · 0% | 45.8% · 90.3% · 0% | 73.6% · 75.0% · 0% | 80.6% · 84.7% · 0% | 72.2% · 75.0% · 93% | 83.3% · 86.1% · 86% | 84.7% · 87.5% · 86% |
| Core 10-doc KB · K=3 · clean | 86.7% · 86.7% · 0% | 86.7% · 86.7% · 0% | 100.0% · 100.0% · 0% | 80.0% · 80.0% · 0% | 80.0% · 80.0% · 0% | 80.0% · 80.0% · 0% | 80.0% · 80.0% · 93% | 80.0% · 80.0% · 93% | 100.0% · 100.0% · 93% |

Noise-seed fluctuation of CCC@3 · split: **test** · run-to-run determinism on re-run of the primary condition: **identical retrievals**

| System | Clean | Noisy seeds 1 / 2 / 3 | Noisy mean ± sd | Δ vs clean |
| :--- | :---: | :---: | :---: | :---: |
| `v0-dense-fixed` | 65.3% | 62.5% / 61.1% / 56.9% | 60.2% ± 2.9% | -5.1 pp |
| `v0b-dense-structured` | 62.5% | 65.3% / 66.7% / 52.8% | 61.6% ± 7.6% | -0.9 pp |
| `v1-hybrid` | 52.8% | 55.6% / 59.7% / 59.7% | 58.3% ± 2.4% | +5.6 pp |
| `v3a-rerank-fixedK` | 41.7% | 44.4% / 43.1% / 45.8% | 44.4% ± 1.4% | +2.8 pp |
| `v3b-adaptive` | 79.2% | 76.4% / 76.4% / 73.6% | 75.5% ± 1.6% | -3.7 pp |
| `v3c-adaptive-coverage` | 86.1% | 88.9% / 84.7% / 80.6% | 84.7% ± 4.2% | -1.4 pp |
| `v3d-gate` | 86.1% | 76.4% / 75.0% / 72.2% | 74.5% ± 2.1% | -11.6 pp |
| `v3e-normalize` | 86.1% | 83.3% / 86.1% / 83.3% | 84.3% ± 1.6% | -1.9 pp |
| `v3-selective` | 90.3% | 83.3% / 88.9% / 84.7% | 85.6% ± 2.9% | -4.6 pp |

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
