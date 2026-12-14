# Evaluation run: `dev-iter5`

_Generated 2026-12-14T10:25:16.304Z by `npm run eval` (eval/runEval.ts)._

- Embeddings: **local** `Xenova/bge-small-en-v1.5`
- Corpus: 41 documents (10 original core docs) · sha256 `00046ac3c78b`
- Benchmark: 59 questions (dev 59 / held-out test 0) · sha256 `8acef652f4bd`
- Systems: `v1-hybrid`, `v3d-gate`, `v3e-normalize`, `v3-selective`

Metric definitions (in-domain questions unless stated):
- **CCC@K — Clean & Complete Context rate (primary):** the top-K context contains *every* gold fact **and** no runbook of a sibling service (same runbook template, different service).
- **CER@K — Complete-Evidence Rate (guardrail):** every gold fact is present, regardless of what else is in the context.
- **Sibling contamination:** share of questions whose context contains a sibling-service runbook (only questions whose gold runbook has siblings).
- **Context precision:** share of returned chunks that belong to a gold document. **False abstention:** in-domain questions answered with an empty context. **OOD abstention:** out-of-domain questions answered with an empty context.

## 1. Primary condition — held-out test split

Split: **test** · in-domain n=0 · out-of-domain n=0 · questions with sibling runbooks n=0

| System | **CCC@3** primary [95% CI] | CER@3 guardrail [95% CI] | Sibling contamination ↓ | Context precision | Evidence recall | Hit@1 | MRR | False abstention ↓ | OOD abstention ↑ | Avg chunks | Avg context chars |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| v1 Hybrid BM25+Dense RRF (current deterministic core) | **—** [—–—] | — [—–—] | — | — | — | — | — | — | — | 0.00 | NaN |
| Iter 4: + relevance abstention gate | **—** [—–—] | — [—–—] | — | — | — | — | — | — | — | 0.00 | NaN |
| Iter 5a: + KB-vocabulary typo correction | **—** [—–—] | — [—–—] | — | — | — | — | — | — | — | 0.00 | NaN |
| Iter 5 (final): + clause-level relevance | **—** [—–—] | — [—–—] | — | — | — | — | — | — | — | 0.00 | NaN |

_Latency is not shown here because the harness caches model calls; see `npm run latency` (eval/results/latency.md) for cold-call retrieval latency._

Paired comparison against **v1 Hybrid BM25+Dense RRF (current deterministic core)** · split: **test** · paired bootstrap over the same questions (4,000 resamples) · McNemar exact test on per-question CCC outcomes.

| Candidate | CCC@3 | Δ CCC [95% CI] | Relative lift [95% CI] | P(lift ≥ 30%) | Wins / losses | McNemar p | Δ CER@3 (guardrail) [95% CI] |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Iter 4: + relevance abstention gate | — → **—** | — [—, —] | **∞** [∞, ∞] | 100% | 0 / 0 | 1.0e+0 | — [—, —] |
| Iter 5a: + KB-vocabulary typo correction | — → **—** | — [—, —] | **∞** [∞, ∞] | 100% | 0 / 0 | 1.0e+0 | — [—, —] |
| Iter 5 (final): + clause-level relevance | — → **—** | — [—, —] | **∞** [∞, ∞] | 100% | 0 / 0 | 1.0e+0 | — [—, —] |

## 2. Primary condition — dev split (used for tuning)

Split: **dev** · in-domain n=50 · out-of-domain n=9 · questions with sibling runbooks n=35

| System | **CCC@3** primary [95% CI] | CER@3 guardrail [95% CI] | Sibling contamination ↓ | Context precision | Evidence recall | Hit@1 | MRR | False abstention ↓ | OOD abstention ↑ | Avg chunks | Avg context chars |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| v1 Hybrid BM25+Dense RRF (current deterministic core) | **62.0%** [48%–76%] | 98.0% [94%–100%] | 54.3% | 46.0% | 99.0% | 94.0% | 97.0% | 0.0% | 0.0% | 3.00 | 3634 |
| Iter 4: + relevance abstention gate | **88.0%** [78%–96%] | 98.0% [94%–100%] | 14.3% | 86.0% | 99.0% | 94.0% | 97.0% | 0.0% | 88.9% | 1.60 | 1942 |
| Iter 5a: + KB-vocabulary typo correction | **88.0%** [78%–96%] | 98.0% [94%–100%] | 14.3% | 86.0% | 99.0% | 94.0% | 97.0% | 0.0% | 88.9% | 1.60 | 1942 |
| Iter 5 (final): + clause-level relevance | **90.0%** [80%–98%] | 100.0% [100%–100%] | 14.3% | 86.0% | 100.0% | 94.0% | 97.0% | 0.0% | 88.9% | 1.62 | 1973 |

_Latency is not shown here because the harness caches model calls; see `npm run latency` (eval/results/latency.md) for cold-call retrieval latency._

Paired comparison against **v1 Hybrid BM25+Dense RRF (current deterministic core)** · split: **dev** · paired bootstrap over the same questions (4,000 resamples) · McNemar exact test on per-question CCC outcomes.

| Candidate | CCC@3 | Δ CCC [95% CI] | Relative lift [95% CI] | P(lift ≥ 30%) | Wins / losses | McNemar p | Δ CER@3 (guardrail) [95% CI] |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Iter 4: + relevance abstention gate | 62.0% → **88.0%** | +26.0 pp [+10.0 pp, +42.0 pp] | **+41.9%** [+15.0%, +84.0%] | 78% | 16 / 3 | 4.4e-3 | +0.0 pp [-6.0 pp, +6.0 pp] |
| Iter 5a: + KB-vocabulary typo correction | 62.0% → **88.0%** | +26.0 pp [+10.0 pp, +42.0 pp] | **+41.9%** [+15.0%, +84.0%] | 78% | 16 / 3 | 4.4e-3 | +0.0 pp [-6.0 pp, +6.0 pp] |
| Iter 5 (final): + clause-level relevance | 62.0% → **90.0%** | +28.0 pp [+14.0 pp, +42.0 pp] | **+45.2%** [+18.9%, +86.4%] | 85% | 16 / 2 | 1.3e-3 | +2.0 pp [+0.0 pp, +6.0 pp] |

## 3. Question categories

CCC@3 / CER@3 per question category (out-of-domain row: abstention rate) · split: **test**

| Category | n | `v1-hybrid` | `v3d-gate` | `v3e-normalize` | `v3-selective` |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Exact identifier | 0 | — / — | — / — | — / — | — / — |
| Symptom paraphrase | 0 | — / — | — / — | — / — | — / — |
| Entity disambiguation | 0 | — / — | — / — | — / — | — / — |
| Multi-document | 0 | — / — | — / — | — / — | — / — |
| Policy lookup (long docs) | 0 | — / — | — / — | — / — | — / — |
| Out-of-domain | 0 | — abstained | — abstained | — abstained | — abstained |

## 4. Operational conditions

CCC@K · CER@K · OOD abstention under each operational condition · split: **test**

| Condition | `v1-hybrid` | `v3d-gate` | `v3e-normalize` | `v3-selective` |
| :--- | :---: | :---: | :---: | :---: |
| Full KB · K=3 · clean | — · — · — | — · — · — | — · — · — | — · — · — |
| Full KB · K=1 · clean | — · — · — | — · — · — | — · — · — | — · — · — |
| Full KB · K=5 · clean | — · — · — | — · — · — | — · — · — | — · — · — |
| Full KB · K=3 · noisy (seed 1) | — · — · — | — · — · — | — · — · — | — · — · — |
| Full KB · K=3 · noisy (seed 2) | — · — · — | — · — · — | — · — · — | — · — · — |
| Full KB · K=3 · noisy (seed 3) | — · — · — | — · — · — | — · — · — | — · — · — |
| Core 10-doc KB · K=3 · clean | — · — · — | — · — · — | — · — · — | — · — · — |

Noise-seed fluctuation of CCC@3 · split: **test** · run-to-run determinism on re-run of the primary condition: **identical retrievals**

| System | Clean | Noisy seeds 1 / 2 / 3 | Noisy mean ± sd | Δ vs clean |
| :--- | :---: | :---: | :---: | :---: |
| `v1-hybrid` | — | — / — / — | — ± — | — |
| `v3d-gate` | — | — / — / — | — ± — | — |
| `v3e-normalize` | — | — / — / — | — ± — | — |
| `v3-selective` | — | — / — / — | — ± — | — |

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
