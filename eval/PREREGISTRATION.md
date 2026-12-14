# Pre-registered success criteria (written before the held-out test run)

Recorded after the baseline measurement and the dev-only parameter sweep
(`eval/results/tuning-dev.json`), and **before** any `selective` configuration was
run on the held-out test split.

## Target metric
**CCC@3 — Clean & Complete Context rate** on in-domain questions of the held-out test
split, primary operational condition (full 41-document KB, context budget K = 3, clean queries).

## Reference system
`v1-hybrid` — structured chunks + BM25/dense RRF, i.e. the deterministic retrieval core of
the current application (the `advanced` mode additionally needs an online Gemini planner and
cannot be run offline; see the report).

## Success criteria for the final configuration (`v3-selective`)
1. Relative lift of CCC@3 vs `v1-hybrid` ≥ **+30%** (point estimate).
2. The lift is above normal fluctuation: the paired-bootstrap 95% CI of the absolute CCC
   difference excludes 0 **and** the McNemar exact test gives p < 0.05.
3. Guardrails (must not be violated):
   - CER@3 (complete evidence) drops by no more than 2 percentage points.
   - False abstention on in-domain questions ≤ 2%.
4. Robustness: the direction of the CCC effect must hold under every other operational
   condition (K = 1/5, three noisy-query seeds, core 10-doc KB) and with a second embedding
   backbone (`Xenova/all-MiniLM-L6-v2`).

## Frozen configuration (chosen a priori, confirmed to sit on the dev plateau)
`SELECTIVE_DEFAULTS` in `server/selectiveRetrieval.ts`:
candidatePool = 10, nearTopMargin = 1.0, minCoverageGain = 0.08, coverageFloor = −8.0,
abstainBelow = −4.0.

---

# Round 2 (written after round 1, before the second held-out run)

## Round-1 outcome (`eval/results/round1-preregistered.md`, configuration `v3d-gate`)
- Criterion 1 (lift ≥ +30%): **met** — CCC@3 52.8% → 86.1% (+63.2%, 95% CI +34.0% … +106.7%).
- Criterion 2 (above fluctuation): **met** — Δ CCC +33.3 pp [+20.8, +45.8], McNemar p = 8.4e-6.
- Criterion 3 (guardrails): **not met** — CER@3 −2.8 pp (limit −2.0 pp); false abstention 0% (met).
- Criterion 4 (robustness): **not met** — core 10-doc KB CCC 80.0% vs 100.0% for `v1-hybrid`;
  on noisy queries the abstention gate fired on in-domain questions (CER 75–82% vs 94–96%).

## Changes for round 2 (designed on the dev split only — `eval/results/dev-iter5.md`)
1. Query normalisation: one-edit typos of words that are neither in the KB vocabulary nor in a
   274k-word English list are corrected against the KB vocabulary (fixes gate false abstentions
   caused by WordPiece fragmentation of misspelt words in the cross-encoder).
2. Clause-level relevance: multi-part questions are split into clauses; a coverage-completion
   candidate whose whole-question relevance is below −8 is accepted if its relevance to the
   unanswered clause is ≥ −4 (the same calibration as the abstention gate); the gate is lifted
   when one of the top-5 candidates answers a clause with relevance ≥ −4.
No threshold was changed. Dev split: primary CCC 88% → 90%, CER 98% → 100%; noisy CER 78–88% → 92–94%.

## Criteria for round 2
Unchanged (criteria 1–4 above). **Disclosure:** this is the second evaluation on the same
held-out test split. The round-1 failure modes were diagnosed on the dev split only, but the fact
that criteria 3–4 failed was learned from the test aggregates, so round-2 test numbers carry a
small risk of optimistic bias; both rounds are reported.
