# Evaluation run: `baseline`

_Generated 2026-12-14T09:44:39.513Z by `npm run eval` (eval/runEval.ts)._

- Embeddings: **local** `Xenova/bge-small-en-v1.5`
- Corpus: 41 documents (10 original core docs) · sha256 `00046ac3c78b`
- Benchmark: 145 questions (dev 59 / held-out test 86) · sha256 `ee7acf9e5095`
- Systems: `v0-dense-fixed`, `v0b-dense-structured`, `v1-hybrid`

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

_Latency is not shown here because the harness caches model calls; see `npm run latency` (eval/results/latency.md) for cold-call retrieval latency._

Paired comparison against **v1 Hybrid BM25+Dense RRF (current deterministic core)** · split: **test** · paired bootstrap over the same questions (4,000 resamples) · McNemar exact test on per-question CCC outcomes.

| Candidate | CCC@3 | Δ CCC [95% CI] | Relative lift [95% CI] | P(lift ≥ 30%) | Wins / losses | McNemar p | Δ CER@3 (guardrail) [95% CI] |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| v0 Dense (fixed 520-char chunks) | 52.8% → **65.3%** | +12.5 pp [+0.0 pp, +25.0 pp] | **+23.7%** [+0.0%, +55.9%] | 33% | 16 / 7 | 9.3e-2 | -15.3 pp [-23.6 pp, -8.3 pp] |
| v0b Dense (structured chunks) | 52.8% → **62.5%** | +9.7 pp [+0.0 pp, +20.8 pp] | **+18.4%** [+0.0%, +44.4%] | 16% | 11 / 4 | 1.2e-1 | -4.2 pp [-9.7 pp, +0.0 pp] |

## 2. Primary condition — dev split (used for tuning)

Split: **dev** · in-domain n=50 · out-of-domain n=9 · questions with sibling runbooks n=35

| System | **CCC@3** primary [95% CI] | CER@3 guardrail [95% CI] | Sibling contamination ↓ | Context precision | Evidence recall | Hit@1 | MRR | False abstention ↓ | OOD abstention ↑ | Avg chunks | Avg context chars |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| v0 Dense (fixed 520-char chunks) | **58.0%** [44%–70%] | 72.0% [60%–84%] | 20.0% | 71.3% | 80.3% | 92.0% | 94.7% | 0.0% | 0.0% | 3.00 | 1578 |
| v0b Dense (structured chunks) | **66.0%** [52%–78%] | 92.0% [84%–98%] | 40.0% | 44.0% | 95.3% | 90.0% | 94.3% | 0.0% | 0.0% | 3.00 | 3538 |
| v1 Hybrid BM25+Dense RRF (current deterministic core) | **62.0%** [48%–76%] | 98.0% [94%–100%] | 54.3% | 46.0% | 99.0% | 94.0% | 97.0% | 0.0% | 0.0% | 3.00 | 3634 |

_Latency is not shown here because the harness caches model calls; see `npm run latency` (eval/results/latency.md) for cold-call retrieval latency._

Paired comparison against **v1 Hybrid BM25+Dense RRF (current deterministic core)** · split: **dev** · paired bootstrap over the same questions (4,000 resamples) · McNemar exact test on per-question CCC outcomes.

| Candidate | CCC@3 | Δ CCC [95% CI] | Relative lift [95% CI] | P(lift ≥ 30%) | Wins / losses | McNemar p | Δ CER@3 (guardrail) [95% CI] |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| v0 Dense (fixed 520-char chunks) | 62.0% → **58.0%** | -4.0 pp [-22.0 pp, +14.0 pp] | **-6.5%** [-30.6%, +25.9%] | 2% | 9 / 11 | 8.2e-1 | -26.0 pp [-38.0 pp, -14.0 pp] |
| v0b Dense (structured chunks) | 62.0% → **66.0%** | +4.0 pp [-8.0 pp, +18.0 pp] | **+6.5%** [-13.2%, +32.1%] | 4% | 7 / 5 | 7.7e-1 | -6.0 pp [-14.0 pp, +0.0 pp] |

## 3. Question categories

CCC@3 / CER@3 per question category (out-of-domain row: abstention rate) · split: **test**

| Category | n | `v0-dense-fixed` | `v0b-dense-structured` | `v1-hybrid` |
| :--- | :---: | :---: | :---: | :---: |
| Exact identifier | 16 | 56% / 75% | 63% / 94% | 50% / 100% |
| Symptom paraphrase | 16 | 75% / 100% | 50% / 100% | 44% / 100% |
| Entity disambiguation | 14 | 64% / 100% | 57% / 100% | 29% / 100% |
| Multi-document | 18 | 50% / 50% | 61% / 78% | 61% / 89% |
| Policy lookup (long docs) | 8 | 100% / 100% | 100% / 100% | 100% / 100% |
| Out-of-domain | 14 | 0% abstained | 0% abstained | 0% abstained |

## 4. Operational conditions

CCC@K · CER@K · OOD abstention under each operational condition · split: **test**

| Condition | `v0-dense-fixed` | `v0b-dense-structured` | `v1-hybrid` |
| :--- | :---: | :---: | :---: |
| Full KB · K=3 · clean | 65.3% · 81.9% · 0% | 62.5% · 93.1% · 0% | 52.8% · 97.2% · 0% |
| Full KB · K=1 · clean | 41.7% · 41.7% · 0% | 66.7% · 66.7% · 0% | 72.2% · 72.2% · 0% |
| Full KB · K=5 · clean | 54.2% · 90.3% · 0% | 44.4% · 98.6% · 0% | 41.7% · 100.0% · 0% |
| Full KB · K=3 · noisy (seed 1) | 62.5% · 73.6% · 0% | 65.3% · 91.7% · 0% | 55.6% · 94.4% · 0% |
| Full KB · K=3 · noisy (seed 2) | 61.1% · 73.6% · 0% | 66.7% · 91.7% · 0% | 59.7% · 95.8% · 0% |
| Full KB · K=3 · noisy (seed 3) | 56.9% · 72.2% · 0% | 52.8% · 84.7% · 0% | 59.7% · 95.8% · 0% |
| Core 10-doc KB · K=3 · clean | 86.7% · 86.7% · 0% | 86.7% · 86.7% · 0% | 100.0% · 100.0% · 0% |

Noise-seed fluctuation of CCC@3 · split: **test** · run-to-run determinism on re-run of the primary condition: **identical retrievals**

| System | Clean | Noisy seeds 1 / 2 / 3 | Noisy mean ± sd | Δ vs clean |
| :--- | :---: | :---: | :---: | :---: |
| `v0-dense-fixed` | 65.3% | 62.5% / 61.1% / 56.9% | 60.2% ± 2.9% | -5.1 pp |
| `v0b-dense-structured` | 62.5% | 65.3% / 66.7% / 52.8% | 61.6% ± 7.6% | -0.9 pp |
| `v1-hybrid` | 52.8% | 55.6% / 59.7% / 59.7% | 58.3% ± 2.4% | +5.6 pp |

## 5. Failure analysis (dev split only — the test split is not inspected for tuning)

Questions that are not clean-and-complete for **v1-hybrid** · split: **dev** (28 total)

| Case | Category | Missing evidence | Sibling runbook in context | Retrieved docs (ranked) |
| :--- | :--- | :--- | :---: | :--- |
| `Q-ED-05` | entity_disambiguation | — | yes | RB-011, RB-001, RB-013 |
| `Q-ED-13` | entity_disambiguation | — | yes | RB-004, RB-028, RB-016 |
| `Q-ED-16` | entity_disambiguation | — | yes | RB-022, RB-005, RB-027 |
| `Q-ED-17` | entity_disambiguation | — | yes | RB-005, RB-027, RB-022 |
| `Q-ED-18` | entity_disambiguation | — | yes | RB-023, RB-006, RB-014 |
| `Q-ED-19` | entity_disambiguation | — | yes | RB-006, RB-023, RB-041 |
| `Q-EI-03` | exact_identifier | — | yes | RB-013, RB-011, RB-001 |
| `Q-EI-09` | exact_identifier | — | yes | RB-021, RB-031, RB-022 |
| `Q-EI-11` | exact_identifier | — | yes | RB-023, RB-006, RB-029 |
| `Q-EI-17` | exact_identifier | — | yes | RB-019, RB-003, RB-030 |
| `Q-EI-18` | exact_identifier | — | yes | RB-020, RB-003, RB-019 |
| `Q-EI-19` | exact_identifier | — | yes | RB-001, RB-026, RB-013 |
| `Q-EI-24` | exact_identifier | — | yes | RB-028, RB-004, RB-018 |
| `Q-MD-14` | multi_doc | — | yes | RB-003, RB-019, RB-020 |
| `Q-OOD-01` | out_of_domain | (should abstain) | — | RB-010, RB-002, RB-011 |
| `Q-OOD-04` | out_of_domain | (should abstain) | — | RB-031, RB-032 |
| `Q-OOD-11` | out_of_domain | (should abstain) | — | RB-021, RB-005, RB-030 |
| `Q-OOD-12` | out_of_domain | (should abstain) | — | RB-013, RB-032, RB-027 |
| `Q-OOD-13` | out_of_domain | (should abstain) | — | RB-027, RB-005, RB-040 |
| `Q-OOD-14` | out_of_domain | (should abstain) | — | RB-031, RB-017, RB-037 |
| `Q-OOD-19` | out_of_domain | (should abstain) | — | RB-009, RB-033, RB-030 |
| `Q-SP-01` | symptom_paraphrase | — | yes | RB-011, RB-026, RB-001 |
| `Q-SP-05` | symptom_paraphrase | — | yes | RB-016, RB-017, RB-014 |
| `Q-SP-11` | symptom_paraphrase | — | yes | RB-024, RB-025, RB-029 |
| `EVAL-01` | multi_doc | `WAF-RULE-204-MAXBODY-10M` | yes | RB-006, RB-023, RB-029 |
| `EVAL-06` | symptom_paraphrase | — | yes | RB-029, RB-007, RB-025 |
| `EVAL-12` | out_of_domain | (should abstain) | — | RB-010, RB-011, RB-002 |
| `EVAL-13` | out_of_domain | (should abstain) | — | RB-021, RB-019, RB-030 |
