# Atlas RAG Studio — CloudOps & SRE Runbook Copilot

> **Module 3 Practical Task: Development of a RAG-Based AI System** (updated for Module 4 — see
> [RAG_IMPROVEMENT_REPORT.md](RAG_IMPROVEMENT_REPORT.md) for the evaluation and the `selective` retrieval mode).

## 1. Main Idea
**Atlas RAG Studio** is a Retrieval-Augmented Generation (RAG) assistant designed for Site Reliability Engineers (SREs) and on-call developers. During production incidents, generic LLMs cannot know an organization's internal error codes, private Slack escalation channels, specific Kubernetes namespaces, database cluster identifiers, or internal SLA thresholds.

Atlas RAG Studio solves this by indexing an annotated corpus of internal engineering runbooks and postmortems into a local persistent vector database using dense semantic embeddings, retrieving the most relevant chunks for any incident question, and grounding a Gemini LLM response strictly in those retrieved documents with verifiable inline citations.

---

## 2. Core RAG Concepts Implemented
1. **Document Chunking with Overlap**: Long Markdown runbooks are segmented into manageable, semantically coherent chunks (`~500` characters with `100`-character overlap) so retrieval locates exact troubleshooting commands and thresholds without losing surrounding context.
2. **Dense Vector Embeddings**: Both document chunks (at ingestion time) and user queries (at query time) are converted into dense vectors, by default with the local `Xenova/bge-small-en-v1.5` model (384-d, no API key) or optionally with Google's `gemini-embedding-2` (`EMBEDDING_PROVIDER=gemini`).
3. **Local Vector Storage & Cosine Similarity Search**: Embeddings, raw chunk text, and structured metadata (`docId`, `service`, `severity`, `owner`, `tags`) are stored in a local persistent vector database (`data/vector_store.json`) and queried via exact cosine similarity ranking ($\text{sim}(q, d) = \frac{q \cdot d}{\|q\|\|d\|}$).
4. **Context-Window Augmentation & Grounded Generation**: The Top-$K$ retrieved chunks are injected into a structured prompt alongside the original user query and passed to `gemini-4-hydrogen` with strict citation instructions (`[RB-001]`) and hallucination guardrails.
5. **RAG vs. Raw LLM Comparison**: The application also exposes a direct request–response LLM mode (without retrieved context) so users can compare grounded RAG answers against ungrounded base model responses side by side.

---

## 3. System Architecture & Design Details

```text
[Source Runbooks (.json / .md)]
        │
        ▼  (scripts/ingest.ts — Chunking & Metadata Extraction)
[Embeddings Client (server/embeddingsClient.ts -> gemini-embedding-2)]
        │
        ▼  (Dense Vectors + Metadata)
[Local Vector Database (server/vectorDb.ts -> data/vector_store.json)]
        ▲
        │  Top-K Cosine Similarity Search
        │
[User Query] ──▶ [Embeddings Client] ──▶ [Retrieved Context Chunks]
                                                   │
                                                   ▼
                  [LLM Client (server/llmClient.ts -> gemini-4-hydrogen)]
                                                   │
                                                   ▼
                  [Web UI (React Console) + Citations & Pipeline Trace]
```

### Key Components
- **`server/embeddingsClient.ts`**: Dedicated embeddings client wrapping `@google/genai` (`gemini-embedding-2`) for single and batch text vectorization with optional Matryoshka output dimensionality (`768` dimensions by default for fast local search and compact storage).
- **`server/vectorDb.ts`**: Local file-backed vector database providing `upsertChunks`, `search` (cosine similarity + optional service/severity filter + similarity threshold), `deleteDocument`, and persistence to `data/vector_store.json`.
- **`server/llmClient.ts`**: Dedicated LLM client wrapping `@google/genai` (`gemini-4-hydrogen`) supporting both standalone Q&A (`askDirect`) and RAG-grounded generation (`askWithContext`).
- **`scripts/ingest.ts`**: Automated CLI ingestion pipeline (`npm run ingest`) that reads `data/source_documents.json`, chunks every document, computes embedding vectors, and populates `data/vector_store.json`.
- **`scripts/cli_rag.ts`**: Optional terminal CLI client (`npm run cli`) for demonstrating headless RAG queries.
- **`server.ts` + `src/`**: Full-stack Express API (`/api/rag/query`, `/api/vector/search`, `/api/documents`, `/api/ingest`) paired with a React + Tailwind CSS Studio UI showing live vector scores, vector previews, source inspection, and RAG vs. Raw LLM comparison.

---

## 4. Dataset Concept & Annotation Schema
The original dataset contained **10 annotated internal CloudOps & SRE documents** (RB-001…RB-010) spanning Kubernetes, PostgreSQL, Redis, Kafka, Auth/JWT, CDN, Terraform, Billing Postmortems, Alerting SLAs, and Zero-Downtime Migrations. For Module 4 the knowledge base was extended to **41 documents** (RB-011…RB-041) so that retrieval quality could be measured under realistic conditions: sibling runbooks written from the same template for other services, postmortems that mention the same alerts and error codes, long multi-section policy documents, and standalone runbooks (details in the improvement report).

Each record follows a structured schema:
- `id`: Unique identifier (e.g., `RB-001`, `PM-2026-04`)
- `title`: Human-readable runbook or postmortem title
- `service`: Target subsystem (`checkout-api`, `aurora-postgres`, `edge-ingress`, `kafka-fulfillment`, etc.)
- `severity`: Operational criticality (`SEV-1`, `SEV-2`, `SEV-3`, `STANDARD`)
- `owner`: Responsible team & Slack channel
- `tags`: Searchable domain keywords
- `lastUpdated`: ISO date string
- `content`: Full Markdown troubleshooting steps, internal error codes, CLI commands, and escalation rules

Users can also add custom documents or generate synthetic runbooks directly from the UI, which are automatically chunked, embedded, and persisted into the local vector database.

---

## 5. Technical Details, Requirements & Limitations

### Requirements
- **Runtime**: Node.js `>= 20` (tested on Node `v22`)
- **Dependencies**: `@google/genai`, `express`, `dotenv`, `react`, `tailwindcss`, `lucide-react`, `tsx`
- **Environment Variable**: `GEMINI_API_KEY` configured server-side in `.env` or environment secrets
- **Optional Local Docker Vector DB**: `docker-compose.yml` is included with a Qdrant configuration for teams wishing to swap the embedded JSON vector store for an external container service.

### Limitations
0. **Measured configuration**: the improvement report measures retrieval with local embeddings; answer generation quality is not measured automatically.
1. **In-Process Flat Vector Index**: The built-in `LocalVectorDatabase` performs exact brute-force cosine similarity over `data/vector_store.json`. This yields 100% recall and zero setup friction for small-to-medium knowledge bases (up to ~25,000 chunks), whereas multi-million-chunk corpora should switch to an HNSW-indexed engine such as Qdrant or pgvector.
2. **Fixed-Character Chunking**: Overlapping character-window chunking respects paragraph boundaries where possible, though complex Markdown tables may still split across chunk boundaries if they exceed the configured chunk size.
3. **API Rate Limits & Connectivity**: Generating embeddings and LLM completions requires an active `GEMINI_API_KEY` and network access to the Gemini API.
4. **Single-Turn Context**: The RAG pipeline evaluates each query independently against the vector database rather than rewriting follow-up queries using multi-turn conversation history.

---

## 6. Demo Video (Step 9)
- **Video Walkthrough Link**: `[Attach your public Google Drive / Loom / YouTube unlisted video URL here before submitting]`
- **Submission Checklist**:
  1. Commit all code, dataset files, and `PROJECT_DESCRIPTION.md` to your public/shared Git repository.
  2. Run `npm run ingest` (or click **Re-index Vector DB** in the UI) and record a 2–3 minute video demonstrating the architecture, dataset, vector search, and RAG vs. Raw LLM comparison.
  3. Paste the video URL above and commit the update.
  4. Submit `Module_3_RAG_[FirstName]_[LastName].txt` containing your `@epam.com` email, Git repository URL, and Video URL.
