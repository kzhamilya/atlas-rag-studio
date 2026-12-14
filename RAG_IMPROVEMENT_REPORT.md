# RAG Subsystem Improvement Report — Atlas RAG Studio

> CloudOps & SRE incident-runbook copilot · Module 4 (Advanced RAG)
> Measurements: held-out test split of a 145-question benchmark over a 41-document runbook KB, local `bge-small-en-v1.5` embeddings, reproducible with `npm run eval`.

## Summary

| | Current system (`v1-hybrid`) | Final system (`v3-selective`) | Change |
| :--- | :---: | :---: | :---: |
| **CCC@3 — Clean & Complete Context** (target) | 52.8% | **90.3%** | **+71.1%** relative · 95% CI [+40.9%, +116.7%] · McNemar p = 4.6×10⁻⁷ |
| CER@3 — Complete evidence (guardrail) | 97.2% | **98.6%** | +1.4 pp |
| Wrong-service runbook in the prompt | 69.4% | **12.2%** | −57 pp |
| Out-of-domain questions abstained | 0% | **85.7%** | false abstention stays 0% |
| Chunks / characters sent to Gemini | 3.00 / 3,706 | **1.58 / 1,934** | −48% context |
| Retrieval latency p50 (2-core CPU) | 22 ms | 1,814 ms | the main cost |

1. **Kick-off.** The two most valuable metrics for an incident copilot are *answerability* (every required command, threshold and channel reaches the generator — CER@K) and *wrong-runbook safety* (no runbook of a sibling service with different values in the prompt). The existing evaluation could not be reused: its test questions were embedded in the planner prompt, its KB indexed one chunk per document, and it had no held-out split or error bars.
2. **Measurement environment.** The KB was extended to 41 documents (template-sibling runbooks, postmortems, long policies), and 145 questions were labelled with verbatim gold facts and split dev/test before any run. An automated harness measures 9 system configurations under 7 operational conditions (K = 1/3/5, three noisy-typing seeds, original 10-doc KB) with bootstrap CIs, McNemar tests and determinism checks.
3. **Diagnosis.** Answerability was already saturated (97.2%), but 69% of questions received a wrong-service sibling runbook: the system always returns K chunks, and the fillers are by construction the most similar *wrong* documents. Earlier "improvements" (structured chunks, hybrid fusion) made it worse. Target: **CCC@3**, with CER@3 as a non-inferiority guardrail; criteria pre-registered.
4. **Enhancement.** A *selective context* stage: a local cross-encoder judges relevance; K becomes a budget, not a quota; a chunk is added only if it is a near-tie or answers a still-uncovered, IDF-weighted part of the question (judged per clause); nothing is returned when nothing is relevant; typos are normalised against the KB vocabulary.
5. **Iterations.** Five, including an informative negative result (reranking alone lowered CCC by 11 pp) and a round whose pre-registered guardrails failed and were fixed in round 2 using dev-split evidence only.

Strongest and weakest points of the final system: §7.

## 1. Kick-off: research setup

### 1.1 The system and where its value comes from

Atlas RAG Studio is an incident copilot for on-call SREs. An engineer types a question in the middle of an incident ("cart 503s, Redis pool timeouts — what's the leak threshold and how do I recycle the pool?"); the RAG subsystem selects runbook chunks; Gemini writes an answer that must quote exact commands, thresholds, channels and error codes with citations.

What makes the answer valuable or harmful is decided almost entirely by the **context the generator receives**:

| Failure in the context | What the on-call engineer experiences | Severity |
| :--- | :--- | :--- |
| A required fact is missing | Partial answer or "no runbook found"; engineer opens the wiki manually | Medium — slower mitigation |
| A **sibling runbook for a different service** is present (same template, different thresholds / scripts / channels) | Answer may blend values, e.g. cart's `--idle-seconds=90` applied to checkout, or the wrong escalation channel | **High — wrong action during an outage** |
| A postmortem with historical values is present | Answer may quote the old `max.poll.interval.ms=15000` instead of today's `45000ms` | High |
| Context for an out-of-scope question | Confident, invented procedure for a system Atlas does not document | High |
| Too much context | More tokens, more latency, more room for the above | Low–medium |

Research on RAG robustness points the same way: highly-ranked but non-relevant ("distracting") passages hurt LLM answer accuracy, while unrelated random passages do much less harm [1, 2], and retrieval of irrelevant context can make answers worse than no retrieval at all [3]. In a template-driven runbook KB, the most similar non-relevant passage is, by construction, the sibling runbook.

### 1.2 Audit of the existing evaluation (why it could not be reused)

The previous report (`docs/archive/ADVANCED_RAG_REPORT_v1.md`) claimed a +180% pass-rate lift. Before building on it, it was audited:

1. **Test-set leakage.** The `advanced` planner prompt listed the benchmark's own scenarios as examples (WAF rule + Terraform origin-shield flag, checkout mitigation + PagerDuty SLA, Aurora lag + DDL + Terraform lock, Snowflake / Apple APNs / Concur as out-of-domain), and the abstention threshold `maxBm25 < 14.0` was chosen against one benchmark query ("Snowflake 'timeout' at 8.36"). There was no held-out split, so the reported numbers measure fit to the 14 questions, not generalisation. *(The examples were replaced by generic descriptions in `server/llmClient.ts`.)*
2. **Retrieval was nearly trivial.** The 10 source runbooks are 800–1,206 characters and the structured chunker merges sections up to 1,350 characters, so the index had **exactly one chunk per document**. Choosing 2–3 chunks out of 10 leaves little to measure, and "fact coverage" was identical to "document recall".
3. **No estimate of noise.** With 14 questions one question moves the pass rate by 7.1 points; no confidence intervals, significance tests or repeat runs were reported.
4. **Reproducibility.** A fresh `npm install` failed on a peer-dependency conflict (`esbuild ^0.25` vs `vite 8` requiring `^0.27 || ^0.28`); fixed by bumping `esbuild` to `^0.28.0`.

### 1.3 Candidate metrics and their business value

| Metric | Definition (per question, averaged) | Business meaning |
| :--- | :--- | :--- |
| **CER@K** — Complete-Evidence Rate | 1 if *every* gold fact (exact command / threshold / channel string) is in the top-K context | "Can the copilot give the complete procedure on the first try?" |
| **Sibling contamination@K** | 1 if the context holds a runbook of a *sibling service* (same template family, different service) | Risk of a wrong-service action |
| **CCC@K** — Clean & Complete Context | 1 if complete **and** not sibling-contaminated | "Everything needed, nothing contradictory" |
| Context precision@K | Share of returned chunks from gold documents | Signal-to-noise of the prompt, token cost |
| Hit@1, MRR | Rank of the first gold chunk | What the engineer sees as the top citation |
| OOD abstention | Out-of-domain question → empty context | Hallucination guard |
| False abstention | In-domain question → empty context | Cost of an over-eager guard |
| Context size, retrieval latency | Characters passed to the LLM, p50/p95 ms | Cost and time-to-answer |

Facts are matched against the exact chunk text that would be sent to Gemini, so they are a necessary condition for a correct answer (answer quality itself needs an LLM judge and is listed under limitations).

### 1.4 Kick-off decision

The two most valuable metrics for this copilot were selected at kick-off:

1. **CER@3 — answerability** (primary hypothesis: the copilot misses evidence, especially for multi-runbook incidents), and
2. **Sibling contamination@3 — wrong-service safety** (secondary).

K = 3 is the production default of `/api/rag/query`. The plan was to measure both on the current system first and then direct the improvement at whichever one carried the larger, statistically clear deficit, with the other acting as a guardrail. Out-of-domain abstention, latency and context size are tracked as supporting metrics.

### 1.5 Evaluation design

**Knowledge base (41 documents).** The original 10 runbooks (`core` tier) were kept unchanged and 31 documents were added (`extended` tier), modelled on how real runbook KBs grow:
- **Template families of sibling runbooks** for other services — Redis-pool 5xx (checkout / cart / search / profile), replica lag (Aurora / inventory MySQL / ledger Postgres), Kafka lag (fulfillment / payments / search indexer / audit), OOMKilled (edge / mesh / batch), credential rotation (JWT / mTLS / partner OAuth), CDN origin protection, deploy tooling. Siblings share structure and vocabulary but differ in every operational value.
- **Postmortems** that mention the same alerts and error codes but contain history (old values), not procedure.
- **Long multi-section policies** (Incident Commander Handbook, on-call policy, change freeze, backup/DR) that split into several chunks, so the right *section* must be found.
- **Standalone runbooks** (DNS failover, Vault, node pressure, Elasticsearch, NAT, feature flags, S3, API gateway).

Family/tier labels live in `eval/corpus_meta.json` and are used **only by the evaluator**; no system sees them.

**Benchmark (145 questions, `data/eval_benchmark.json`).** 131 new questions plus the 14 legacy questions (kept for continuity):

| Category | Count | What it stresses |
| :--- | :---: | :--- |
| Exact identifier | 27 | error codes, alert names, scripts, flags in the question |
| Symptom paraphrase | 27 | customer-visible symptoms, no internal identifiers |
| Entity disambiguation | 24 | service named in plain words; answer differs between sibling runbooks |
| Multi-document | 30 | 2–3 runbooks / policies needed for one incident |
| Policy lookup | 14 | a specific section inside a long policy document |
| Out-of-domain | 23 | 7 off-topic (HR, travel, IT, legal) and 16 *near-domain* technical questions (MongoDB, RabbitMQ, Redis Sentinel, Consul, Snowflake…) that share vocabulary with the KB |

Every gold fact is checked to occur verbatim in one of its gold documents (`validateBenchmark` runs before every evaluation). Questions were split **59 dev / 86 held-out test**, stratified by category with a fixed seed, **before any system was run**. All tuning and failure analysis used dev only; the test split was evaluated once per pre-registered configuration.

**Operational conditions** (every system is measured under all of them):

| Condition | Why |
| :--- | :--- |
| Full KB · K=3 · clean queries | **Primary** — production default |
| K=1 and K=5 | tighter / looser context budgets |
| Noisy queries, 3 seeds | on-call typing: lower-case, no punctuation, abbreviations (`k8s`, `db`, `pg`, `repl`), 25% word-level typos; identifiers left intact because they are pasted from alerts |
| Core 10-doc KB | the original KB, to see what changes as the KB grows |

**Statistics.** 95% percentile-bootstrap CIs (4,000 resamples) for every headline metric; paired bootstrap for differences and relative lifts; exact McNemar test on per-question outcomes; the primary condition is re-run to verify run-to-run determinism; the spread across the three noise seeds gives the perturbation fluctuation.

**Embedding backend.** All measurements use the local `Xenova/bge-small-en-v1.5` model (384-d) run in-process. It is deterministic, free and reproducible offline. The harness also supports `--provider=gemini` (production `gemini-embedding-2`); the `advanced` mode needs the online Gemini planner, so it could not be measured in this offline environment (see §8).

## 2. Automated testing environment

```bash
npm run eval                                           # 9 systems x 7 conditions -> eval/results/latest.{json,md}
npm run eval -- --systems=v1-hybrid,v3-selective --label=my-run
npm run eval -- --provider=gemini --systems=v1-hybrid,v2-advanced-llm,v3-selective --label=gemini
npm run tune                                           # dev-only sweep of the selective mode thresholds
npm run latency                                        # cold-call retrieval latency
```

| File | Role |
| :--- | :--- |
| `eval/runEval.ts` | Runner: builds in-memory indices per (KB, chunking), runs every system under every condition, re-runs the primary condition to check determinism, writes JSON + Markdown |
| `eval/harness/metrics.ts` | Per-question scoring (CCC, CER, evidence recall, doc recall, Hit@1, MRR, context precision, sibling contamination, abstention), aggregation, bootstrap CIs, paired bootstrap, McNemar |
| `eval/harness/perturb.ts` | Seeded noisy-query generator |
| `eval/harness/systems.ts` | Registry of system configurations; every system is a real `server/ragPipeline.ts` code path |
| `eval/harness/report.ts` | Markdown report: headline tables with CIs, paired comparisons, categories, conditions, fluctuation, dev-split failure list |
| `eval/harness/embeddingCache.ts`, `rerankCache.ts` | Disk caches (pure speed-up; values are bit-identical to fresh computation) |
| `eval/tuneSelective.ts` | Dev-only parameter sweep |
| `eval/latencyProfile.ts` | Cold-call latency (the harness caches model calls, so it does not time them) |
| `eval/PREREGISTRATION.md` | Success criteria fixed before the held-out run |

The same code is reachable from the UI: the **Evaluation Lab** tab shows the committed run and can re-measure the primary condition with the server's embedding backend.

## 3. Baseline: current system state

Full run: [`eval/results/baseline.md`](eval/results/baseline.md). Systems are real code paths of the application: `v0` = Module-3 dense search on fixed 520-char chunks, `v0b` = dense search on structured chunks, `v1` = **hybrid BM25 + dense RRF on structured chunks — the deterministic retrieval core of the current application** (the `advanced` mode wraps exactly this search with an online LLM planner).

**Held-out test split, primary condition (full KB, K = 3):**

| System | CCC@3 | CER@3 | Sibling contamination | Context precision | Hit@1 | OOD abstention |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| v0 dense, fixed chunks | 65.3% | 81.9% | 28.6% | 70.8% | 86.1% | 0% |
| v0b dense, structured chunks | 62.5% | 93.1% | 46.9% | 45.8% | 88.9% | 0% |
| **v1 hybrid RRF (current)** | **52.8%** | **97.2%** | **69.4%** | 46.3% | 94.4% | **0%** |

### Findings

1. **Answerability is already saturated.** The current core puts every required fact into the context for 97.2% of test questions (95% CI 93–100%). Raising CER@3 by 30% is impossible (the ceiling is +2.9%), so the kick-off primary hypothesis was **rejected by measurement**.
2. **Wrong-service contamination is the dominant defect, and every past "improvement" made it worse.** 69.4% of questions about a service that has sibling runbooks get a sibling's runbook in the context. Structured chunking (28.6% → 46.9%) and hybrid fusion (→ 69.4%) each *increased* it, because both make the template-identical siblings look even more relevant. Only 46% of the context passed to Gemini comes from the right document.
3. **The ranking is fine; the selection is not.** The correct runbook is rank 1 for 94% of questions. On dev, the non-gold slots were filled by other runbooks/policies (36), siblings (22) and postmortems (22) — the latter with outdated values (e.g. PM-2026-05's `15000 ms` poll interval next to today's `45000ms`).
4. **The problem only appears as the KB grows.** On the original 10-document KB the same system scores 100% CCC: no runbook there has a sibling. Contamination is a scaling defect, invisible to the previous evaluation.
5. **No abstention at all.** All 23 out-of-domain questions received three unrelated runbooks.
6. **"Just lower K" is not a fix.** With K = 1 the current system reaches 72.2% CCC, but CER collapses to 72.2% (−25 pp): every multi-runbook incident becomes incomplete.

### Milestone conclusion 1 — what primarily needs to be improved

The bottleneck is **context selection under a fixed K**: the system always returns K chunks, and the K−1 fillers are, by construction, the most similar wrong documents. The improvement target therefore becomes **CCC@3 (Clean & Complete Context)**: it rewards removing contaminating chunks only if completeness is kept, so it cannot be gamed by returning fewer chunks (CER falls) or more chunks (contamination rises). **CER@3 becomes a non-inferiority guardrail.** The success criteria were written down in [`eval/PREREGISTRATION.md`](eval/PREREGISTRATION.md) before any candidate system was run on the test split.

## 4. Choice of enhancement and rationale

### 4.1 Signals available to decide relevance (dev split only)

Dev-split candidate lists (top-10 hybrid) were scored three ways:

- **Dense cosine** barely separates the gold runbook from its siblings (e.g. 0.80 vs 0.77 for the session-store question) — bi-encoders compress "cart" vs "checkout" into almost the same vector.
- **BM25** separates better but mixes in template vocabulary.
- **A cross-encoder** (`ms-marco-MiniLM-L-6-v2`, 22M parameters, reads query and chunk together) separates clearly: the gold runbook typically scores +2…+6, siblings −2…−9, and every dev out-of-domain question's best score is ≤ −2.2. Its weakness: for a multi-part question it scores a runbook that answers only one clause very low (e.g. the on-call policy for "…and who gets paged if the primary doesn't ack?" scored below −9).

### 4.2 Options considered

| Option | Expected effect on CCC@3 | Verdict |
| :--- | :--- | :--- |
| Better embedding model / fine-tuning | Better ranking — but ranking is already 94% Hit@1; fixed K still fills slots | Does not address the cause |
| Chunking changes (smaller chunks, parent-doc) | Changes what a slot holds, not how many slots are filled | Does not address the cause |
| Query rewriting / HyDE / LLM decomposition | Better recall for paraphrases; recall is saturated; adds an LLM call | Low value here |
| Metadata filter by service | Removes siblings when a service is named, but many questions name no service, and policies have no service | Brittle, partial |
| Graph RAG (runbook ↔ policy links) | Helps multi-runbook recall, which is not the bottleneck | Low value here |
| **Cross-encoder rerank, fixed K** | Better order of the same K chunks | Tested as iteration 1 to verify the diagnosis |
| **Relevance-calibrated adaptive K + coverage completion + abstention** | Removes fillers, keeps genuinely needed second/third runbooks, abstains when nothing is relevant | **Chosen** |

### 4.3 The selective-context technique

`server/selectiveRetrieval.ts` (mode `selective`, now the application default):

1. **Candidates**: existing hybrid BM25 + dense RRF, top 10.
2. **Relevance**: cross-encoder logit for every (question, chunk) pair.
3. **Abstention gate**: if the best relevance is below −4, return no context; the generator then says that no Atlas runbook covers the question.
4. **Adaptive K** (K becomes a budget): keep the best chunk; add another only if
   - its relevance is within 1.0 logit of the best (a genuine tie, e.g. runbook vs its postmortem), or
   - it **covers query aspects that the selected chunks do not cover** — IDF-weighted query terms (rare, discriminative terms like `ack`, `sla`, `sev-1`, `cart` count; template words like `redis`, `pool` barely count), with ≥ 8% of the query weight and relevance ≥ −8.
5. Every selected chunk carries a human-readable reason ("covers unanswered query aspects: ack, sla (+27% of query weight)"), shown in the RAG Console trace.

Iteration 5 (§5) later added two query-side steps: typo normalisation against the KB vocabulary before step 1, and clause-level relevance in steps 3–4.

All thresholds were fixed a priori and then confirmed on a 192-configuration dev-only sweep ([`eval/results/tuning-dev.json`](eval/results/tuning-dev.json)): CCC on dev is flat (0.86–0.88) for relevance margin 1.0–1.5, coverage gain 0.05–0.08, floor −8…−10 and gate −3…−6, so the result does not hinge on a lucky threshold.

## 5. Iterations

Each iteration is a configuration of the same `selective` code path, so every step can be re-measured with `npm run eval`. Numbers below are CCC@3 / CER@3 on the primary condition; the full tables (CIs, categories, conditions, fluctuation) are in [`eval/results/iterations.md`](eval/results/iterations.md).

| # | System | Hypothesis | Dev CCC / CER | **Test CCC / CER** | Sibling contam. (test) | Multi-doc CER (test) | OOD abstention (test) |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| — | `v1-hybrid` (current) | — | 62.0 / 98.0 | **52.8 / 97.2** | 69.4% | 88.9% | 0% |
| 1 | `v3a-rerank-fixedK` | a better *order* is enough | 48.0 / 94.0 | **41.7 / 91.7** | 81.6% | 66.7% | 0% |
| 2 | `v3b-adaptive` | drop chunks not near the best relevance | 76.0 / 80.0 | **79.2 / 81.9** | 4.1% | 27.8% | 0% |
| 3 | `v3c-adaptive-coverage` | add back chunks that answer uncovered parts | 88.0 / 98.0 | **86.1 / 94.4** | 12.2% | 77.8% | 0% |
| 4 | `v3d-gate` *(round-1 pre-registered)* | abstain when nothing is relevant | 88.0 / 98.0 | **86.1 / 94.4** | 12.2% | 77.8% | 85.7% |
| 5a | `v3e-normalize` | fix typo-induced false abstentions | 88.0 / 98.0 | **86.1 / 94.4** | 12.2% | 77.8% | 85.7% |
| 5 | **`v3-selective` (final)** | judge secondary runbooks per clause | **90.0 / 100.0** | **90.3 / 98.6** | **12.2%** | **94.4%** | **85.7%** |

### Iteration 1 — cross-encoder reranking with fixed K (negative result)
**Change:** re-order the 10 hybrid candidates by cross-encoder relevance, still return 3.
**Result:** CCC fell 52.8% → 41.7% (−11.1 pp, CI [−20.8, −2.8], McNemar p = 0.039) and CER fell 5.6 pp. Hit@1 rose to 100%, so the reranker *does* find the right runbook first.
**Why it failed:** with a fixed K the extra slots are still filled, and the cross-encoder, which scores each runbook against the *whole* multi-part question, prefers a look-alike sibling over the policy that answers the second clause. Multi-document CER dropped from 88.9% to 66.7%.
**Conclusion:** confirms the diagnosis — the textbook fix (reranking) cannot work while K is a quota. Next: make K a budget.

### Iteration 2 — adaptive K by relevance margin
**Change:** keep only chunks within 1.0 logit of the best one.
**Result:** CCC 79.2% (+50% relative), sibling contamination 69% → 4%, context precision 97%, 1.13 chunks per question on average. **But CER collapsed to 81.9%** (multi-document 27.8%): the guardrail is broken.
**Why:** for "Payments settlement is lagging in a SEV-1 — max replicas, and who is paged if the primary doesn't ack in 10 minutes?" the on-call policy is essential but far below the best runbook's relevance, so it is cut.
**Conclusion:** relevance alone cannot tell a *needed second runbook* from a *distracting sibling*; what distinguishes them is whether they answer **something the first chunk does not**.

### Iteration 3 — query-coverage completion
**Change:** also accept a lower-ranked chunk when it covers IDF-weighted query aspects that the selected chunks do not cover (≥ 8% of the query weight, relevance ≥ −8). Siblings cover the same aspects as the chosen runbook (`redis`, `pool`, `503`) and add nothing; the severity matrix covers `ack`, `sla`, `sev-1` and is added.
**Result:** CCC 86.1% (+63% relative, CI +34% … +107%), CER 94.4%, multi-document CER back to 77.8%, still only 1.54 chunks per question.

### Iteration 4 — relevance abstention gate (round 1, pre-registered)
**Change:** return no context when the best cross-encoder relevance is below −4.
**Result:** 85.7% of test out-of-domain questions abstained, 0% false abstention on clean in-domain questions, CCC unchanged.
**Round-1 verdict against the pre-registered criteria:** lift and significance **met**, but CER −2.8 pp (limit −2 pp) and robustness **not met**: on noisy queries the gate abstained on valid questions (CCC −11.6 pp vs clean, CER 75–82%), and the core 10-doc KB scored 80% vs 100%.

### Iteration 5 — robustness: query normalisation + clause-level relevance (round 2)
Diagnosis on the **dev** split (`eval/results/dev-iter5.md`):
- *Typos.* "bakset", "apprve", "depoly" are split by the cross-encoder's WordPiece tokenizer into meaningless fragments; relevance drops below the gate. **Fix 5a:** correct one-edit typos against the KB's own vocabulary, but only for tokens that are neither KB words nor in a 274k-word English list and are not inflections (a first version also "corrected" valid words, e.g. `charged→changed`, `store→storm`; the English-word filter removed all such cases — 0 rewrites on clean dev questions, 100 of the 177 noisy dev questions corrected, e.g. `reids→redis`, `depoly→deploy`, `shits→shifts`).
- *Secondary runbooks.* The on-call policy scored below −9 against the whole payments question, under the −8 floor. **Fix 5:** split multi-part questions into clauses; a completion candidate is judged by its relevance to *the clause it answers* (≥ −4, the same calibration as the gate, no new tuned constant), and the gate is lifted if one of the top-5 candidates answers a clause.

**Result (test):** CCC **90.3%**, CER **98.6%**, multi-document CER 94.4%, core KB 100%, noisy CCC 83.3 / 88.9 / 84.7% (iteration 4: 76.4 / 75.0 / 72.2%).

### Milestone conclusion 2
Ranking was never the problem. **Deciding how much context to pass**, with an explicit reason per chunk and the option to pass nothing, is what moved the target metric. Each component was necessary: without coverage completion multi-document answers break (iteration 2), without the gate out-of-domain questions get confident context, without normalisation and clause relevance the gate and K-budget are brittle on real typing and multi-part incidents.

## 6. Final results

### 6.1 Against the pre-registered criteria (held-out test, primary condition)

| Criterion | Round 1 — `v3d-gate` | **Round 2 — `v3-selective` (final)** |
| :--- | :--- | :--- |
| 1. CCC@3 lift vs `v1-hybrid` ≥ +30% | +63.2% ✅ | **+71.1%** (52.8% → 90.3%) ✅ |
| 2. Above normal fluctuation | Δ +33.3 pp [+20.8, +45.8], p = 8.4e-6 ✅ | **Δ +37.5 pp [+25.0, +50.0]; relative lift 95% CI [+40.9%, +116.7%]; 29 wins / 2 losses; McNemar p = 4.6e-7; P(lift ≥ 30%) = 100% of bootstrap resamples** ✅ |
| 3a. CER@3 drop ≤ 2 pp | −2.8 pp ❌ | **+1.4 pp** [−2.8, +5.6] (97.2% → 98.6%) ✅ |
| 3b. False abstention ≤ 2% | 0.0% ✅ | **0.0%** ✅ |
| 4a. Direction holds under K=1 / K=5 | ✅ / ✅ | ✅ 76.4 vs 72.2 / ✅ 91.7 vs 41.7 |
| 4b. Direction holds on noisy queries | ✅ but brittle (−11.6 pp vs clean) | ✅ 83.3 / 88.9 / 84.7 vs 55.6 / 59.7 / 59.7 |
| 4c. Direction holds on the core 10-doc KB | ❌ 80.0 vs 100.0 | ✅ 100.0 vs 100.0 (no siblings exist there; parity is the best possible) |
| 4d. Second embedding backbone | — | ✅ all-MiniLM-L6-v2: 45.8% → 91.7% (+100%, CI [+60%, +167%], p = 1.0e-8), CER 94.4% → 98.6% |

The 30% threshold is cleared by the **lower** end of the 95% confidence interval, not only by the point estimate. Because round 2 is the second look at the same test split (see the disclosure in `eval/PREREGISTRATION.md`), the conservative claim is the round-1 result, which already met the primary criterion with a CI lower bound of +34%.

### 6.2 What changed for the engineer (test split, final vs current)

| | Current `v1-hybrid` | Final `v3-selective` |
| :--- | :---: | :---: |
| Questions with clean **and** complete context | 52.8% | **90.3%** |
| Questions with a wrong-service runbook in the prompt | 69.4% | **12.2%** |
| Share of prompt chunks from the right document (context precision) | 46.3% | **88.0%** |
| Top citation is the right runbook (Hit@1) | 94.4% | **100%** |
| Multi-runbook incidents with complete evidence | 88.9% | **94.4%** |
| Out-of-domain questions answered with an empty context | 0% | **85.7%** (20 of 23 across both splits) |
| Valid questions wrongly abstained (clean text) | 0% | **0%** |
| Chunks per question | 3.00 | **1.58** (43 questions get 1 chunk, 16 get 2, 13 get 3) |
| Context sent to Gemini | 3,706 chars | **1,934 chars (−48%)** |

### 6.3 Fluctuation and robustness

- **Run-to-run:** every system produced identical retrievals when the primary condition was re-run, and iteration 4 reproduced its round-1 numbers exactly in a separate process. The pipeline is deterministic, so the uncertainty comes from the choice of questions, which the bootstrap CIs and McNemar tests quantify.
- **Query noise (3 seeds):** final CCC 83.3 / 88.9 / 84.7% (mean 85.6 ± 2.9) vs current 55.6 / 59.7 / 59.7% (58.3 ± 2.4). The gap (+27 pp) is about nine times the seed-to-seed standard deviation.
- **Embedding backbone:** with `all-MiniLM-L6-v2` (`eval/results/robustness-minilm.md`) the current core gets worse (45.8%) and the final system better (91.7%), so the effect does not depend on a single embedding model.
- **Legacy 14-question benchmark** (on the 41-doc KB): 10 of 11 in-domain questions clean & complete (current core: 5), all 3 out-of-domain questions abstained.

### 6.4 Cost

`npm run latency` ([`eval/results/latency.md`](eval/results/latency.md)) — cold model calls, 37 questions, 2-core CPU, generation excluded:

| Mode | p50 | p95 | Context tokens (≈) |
| :--- | :---: | :---: | :---: |
| `hybrid` | 22 ms | 30 ms | ~936 |
| `selective` | 1,814 ms | 2,377 ms | ~411 |

The cross-encoder (10 candidates, plus up to a few clause-level calls) adds ~1.8 s on this machine. That is less than a typical Gemini generation call and comparable to the `advanced` mode's extra planner round-trip, but it is the main price of the improvement (see §7). It is partly offset by 56% fewer prompt tokens.

### 6.5 Remaining errors of the final system (test split, inspected only after the configuration was frozen)

- **6 sibling contaminations.** Four were admitted by coverage completion because the sibling contains an everyday word that happens to be rare in a 41-document KB ("We **see** ERR-SRCH-5007…" pulled in the cart runbook; "**long-running**" and "**route**" pulled the Aurora runbook into inventory questions; "deploy, **block**" pulled ArgoCD into a Terraform question). Two were cross-encoder near-ties: `profile-api` (1.7) vs `checkout-api` (2.2) for a checkout question — both runbooks use the same `flush-idle-redis.js` tool — and Aurora (1.3) vs ledger Postgres (2.0).
- **1 incomplete multi-runbook answer** (JWT rotation + "when must the IC page the VP"): the budget of 3 was spent on the JWKS postmortem and the severity matrix before the Incident Commander Handbook section.
- **2 near-domain out-of-domain questions not abstained** — "MongoDB Atlas replica-set failover" and "Redis Sentinel failover for the recommendations cache" score as relevant to the Postgres/MySQL failover and Redis runbooks (a third, the WordPress TLS question, fails on dev).
- Under noisy typing, 1–4 of 72 valid questions per seed are still abstained (1.4–5.6%).

## 7. Strongest and weakest points of the final system

### Strongest
1. **It fixes the failure that matters most for an incident copilot.** Wrong-service runbooks in the prompt fall from 69% to 12% of questions, while complete evidence goes *up* (97.2% → 98.6%). The engineer gets the cart runbook alone for a cart question, not cart + checkout + a 2026 postmortem.
2. **The gain is statistically solid and robust.** Held-out test, pre-registered criteria, CI lower bound above +30%, p < 10⁻⁶, and the same direction under K=1/5, noisy typing, the original 10-doc KB and a second embedding model.
3. **It can say "I don't know".** 20 of 23 out-of-domain questions get no context, with 0% false abstention on clean in-domain questions; the existing generation prompt already turns an empty context into an explicit "no Atlas runbook covers this".
4. **Explainable and steerable.** Every chunk carries a reason ("covers unanswered query aspects: ack, sla (+27% of query weight)"; "answers an unanswered clause (relevance −1.2)"), and normalised queries and clauses are shown in the RAG Console trace.
5. **Fully local retrieval.** Embeddings, BM25, reranker and selection run in-process without an API key or quota: deterministic, free, reproducible in CI, and the old `advanced` mode's LLM planner is no longer needed for multi-runbook incidents.
6. **Cheaper prompts.** Half the context (1.58 instead of 3 chunks, −48% characters).
7. **A reusable measurement asset.** 145 verified questions with a frozen dev/test split, 7 operational conditions, CIs and significance tests in one command; the same harness runs with Gemini embeddings and the LLM-planner mode when a key is available.

### Weakest
1. **Latency.** ~1.8 s p50 / 2.4 s p95 extra on a 2-core CPU for the cross-encoder (vs 22 ms for hybrid). Mitigations: an int8-quantised reranker, fewer candidates (top-6), multi-threaded ONNX sessions, or a GPU.
2. **The coverage model is lexical and IDF over a small KB is noisy.** Everyday words that are accidentally rare in 41 documents ("see", "route", "block") let siblings back in — 4 of the 7 remaining in-domain errors; 2 more are cross-encoder near-ties between runbooks that share a tool. IDF will shift as the KB grows, so thresholds should be re-checked with `npm run tune`; a larger stop-word list or an NLI-style "does this chunk answer part of the question" judge would be more principled.
3. **Near-domain out-of-domain questions** (another vendor's failover, another Redis deployment) still get context. The ms-marco cross-encoder judges topical relevance, not "is this *our* system".
4. **Thresholds are corpus-calibrated.** The relevance margin 1.0, gate −4, coverage gain 8% and floors were confirmed on 59 dev questions of one synthetic KB; a different KB or reranker needs re-calibration. The test split was used twice (round 1 and round 2).
5. **Typo robustness is good, not perfect.** Noisy-query completeness (87.5–93.1%) is still below the current core's (94.4–95.8%), and 1–4% of noisy valid questions are abstained.
6. **English-only and retrieval-only evaluation.** The reranker, stop-words and word list are English; answer quality, citation faithfulness and refusal wording of Gemini were not measured.
7. **Not measured against the existing `advanced` mode or on Gemini embeddings** in this offline environment (no API access); both are one command away (§9).

## 8. Limitations and threats to validity

- **Synthetic, self-authored data.** The 31 added documents and 131 new questions were written by the same author who built the system, so topic coverage and wording may favour it. Mitigations: categories designed before any system run, facts verified verbatim, a fixed random split, the 14 legacy questions written by someone else included, and the improvement holding on them (10/11 vs 5/11).
- **Proxy metric.** CCC measures what reaches the generator, not the answer. The literature [1–3] and the domain argument (§1.1) motivate it, but an end-to-end check with an LLM judge on Gemini answers is the natural next step.
- **Scale.** 41 documents / 46 chunks. Larger KBs make contamination more likely (more siblings), which favours the selective approach but also stresses the IDF-based coverage model.
- **Second look at the test split** (round 2) — disclosed; the round-1 result alone already meets the primary criterion.
- **Offline backends.** Measurements use local `bge-small` embeddings; production can use `gemini-embedding-2`. The cross-encoder and selection logic are independent of the embedding model, and the MiniLM run supports transfer, but the Gemini configuration still has to be measured with `--provider=gemini`.

## 9. How to reproduce

```bash
npm install
npm run eval -- --label=iterations                 # full matrix: ~25 min cold on 2 CPU cores, a few minutes once eval/.cache is warm
npm run eval -- --split=dev --label=dev-check      # development runs never touch the test split
npm run tune                                        # dev-only threshold sweep
npm run latency                                     # cold-call latency
LOCAL_EMBEDDING_MODEL=Xenova/all-MiniLM-L6-v2 LOCAL_EMBEDDING_DTYPE=q8 \
  npm run eval -- --systems=v1-hybrid,v3d-gate,v3-selective --label=robustness-minilm
# with a Gemini key: production embeddings and the LLM-planner mode
npm run eval -- --provider=gemini --systems=v1-hybrid,v2-advanced-llm,v3-selective --label=gemini
```

Committed runs: `eval/results/baseline.md` (current state), `round1-preregistered.md`, `dev-iter5.md`, `iterations.md` (final), `robustness-minilm.md`, `latency.md`, `tuning-dev.json`.

## 10. Change log

| Area | Change |
| :--- | :--- |
| Retrieval | New `selective` mode (`server/selectiveRetrieval.ts`, `rerankerClient.ts`, `queryCoverage.ts`) — now the default in the UI, `/api/rag/query` and the CLI |
| Embeddings | Pluggable backend (`EMBEDDING_PROVIDER=local` default / `gemini`); vector store re-indexes automatically when the model or the KB changes |
| Data | KB extended from 10 to 41 documents; benchmark replaced by 145 labelled questions with a dev/test split (old benchmark and report kept in `docs/archive/`) |
| Evaluation | New harness `eval/` (runner, metrics, bootstrap/McNemar, perturbations, report renderer, tuning, latency); old `scripts/evaluate_rag.ts`, `server/reportGenerator.ts`, `data/eval_results.json` removed |
| Advanced mode | Benchmark-specific examples removed from the planner prompt (test leakage); not re-measured (needs Gemini) |
| UI | **Docs & Export tab removed**, along with the sidebar "Download Project ZIP" button, `/api/export-zip`, `/api/project-doc`, `src/utils/downloadZip.ts` and the `jszip` dependency; Evaluation Lab rebuilt for the new results; RAG Console shows reranker scores, selection reasons, normalised query and clauses; retrieval trace is returned even when Gemini generation fails |
| Build | `esbuild` bumped to `^0.28.0` (fresh `npm install` failed); `npm start` now runs `tsx server.ts` (`node server.ts` crashed on TypeScript parameter properties) |

## References

1. F. Cuconasu et al., *The Power of Noise: Redefining Retrieval for RAG Systems*, SIGIR 2024. https://arxiv.org/abs/2401.14887
2. C. Amiraz, F. Cuconasu, S. Filice, Z. Karnin, *The Distracting Effect: Understanding Irrelevant Passages in RAG*, 2025. https://arxiv.org/abs/2505.06914
3. O. Yoran, T. Wolfson, O. Ram, J. Berant, *Making Retrieval-Augmented Language Models Robust to Irrelevant Context*, ICLR 2024. https://arxiv.org/abs/2310.01558
