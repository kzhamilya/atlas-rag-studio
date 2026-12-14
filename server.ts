import 'dotenv/config';
import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { embeddingsClient } from './server/embeddingsClient.ts';
import { RERANKER_MODEL } from './server/rerankerClient.ts';
import {
  loadEvalBenchmark,
  loadEvalSummary,
  loadReportMarkdown,
  runQuickEvaluation,
} from './server/evalService.ts';
import {
  addAndIndexDocument,
  ensureVectorStorePopulated,
  getNextRunbookId,
  ingestAllDocuments,
  readSourceDocuments,
  removeDocumentAndVectors,
} from './server/ingestionService.ts';
import { llmClient } from './server/llmClient.ts';
import { runRagRetrieval } from './server/ragPipeline.ts';
import {
  ChunkingStrategy,
  RagMode,
  RagQueryResponse,
  SeverityLevel,
  SourceDocument,
} from './server/types.ts';
import { vectorDb } from './server/vectorDb.ts';

const PORT = Number(process.env.PORT) || 3000;

function validateNonEmptyString(value: unknown, maxLen = 4000): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  return trimmed;
}

function getSafeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : 'Unexpected server error.';
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.error?.message) {
      return String(parsed.error.message);
    }
  } catch {
    // Not a JSON string
  }
  return raw;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Auto-index the dataset in the background when the store is empty or was built with another
  // embedding model (local embeddings need no key; Gemini embeddings need GEMINI_API_KEY).
  if (embeddingsClient.provider === 'local' || process.env.GEMINI_API_KEY?.trim()) {
    ensureVectorStorePopulated().catch((err) => {
      console.warn('[Atlas RAG] Deferred auto-index warning:', getSafeErrorMessage(err));
    });
  }

  app.get('/api/stats', async (_req: Request, res: Response) => {
    try {
      if (embeddingsClient.provider === 'local' || process.env.GEMINI_API_KEY?.trim()) {
        await ensureVectorStorePopulated();
      }
      res.json({
        stats: vectorDb.getStats(),
        llmModel: llmClient.model,
        plannerModel: llmClient.plannerModel,
        embeddingModel: embeddingsClient.model,
        embeddingProvider: embeddingsClient.provider,
        rerankerModel: RERANKER_MODEL,
      });
    } catch (err) {
      res.status(500).json({ error: getSafeErrorMessage(err) });
    }
  });

  app.get('/api/documents', (_req: Request, res: Response) => {
    try {
      const documents = readSourceDocuments();
      res.json({ documents });
    } catch (err) {
      res.status(500).json({ error: getSafeErrorMessage(err) });
    }
  });

  app.post('/api/documents', async (req: Request, res: Response) => {
    try {
      const title = validateNonEmptyString(req.body?.title, 200);
      const service = validateNonEmptyString(req.body?.service, 80);
      const owner = validateNonEmptyString(req.body?.owner, 160) ?? 'Platform SRE (#ops-triage)';
      const content = validateNonEmptyString(req.body?.content, 20000);
      const rawSeverity = String(req.body?.severity ?? 'SEV-2').toUpperCase();
      const validSeverities = new Set<SeverityLevel>(['SEV-1', 'SEV-2', 'SEV-3', 'STANDARD']);
      const severity: SeverityLevel = validSeverities.has(rawSeverity as SeverityLevel)
        ? (rawSeverity as SeverityLevel)
        : 'SEV-2';

      if (!title || !service || !content) {
        res.status(400).json({ error: 'Title, service, and content are required.' });
        return;
      }

      const tagsInput = Array.isArray(req.body?.tags)
        ? req.body.tags.filter((t: unknown): t is string => typeof t === 'string' && t.trim().length > 0)
        : [];

      const existing = readSourceDocuments();
      const docId =
        typeof req.body?.id === 'string' && /^[A-Za-z0-9_-]{2,32}$/.test(req.body.id.trim())
          ? req.body.id.trim()
          : getNextRunbookId(existing);

      const doc: SourceDocument = {
        id: docId,
        title,
        service: service.toLowerCase().replace(/[^a-z0-9-_]/g, '-'),
        severity,
        owner,
        tags: tagsInput.length > 0 ? tagsInput.slice(0, 8) : [service.toLowerCase(), 'runbook'],
        lastUpdated: new Date().toISOString().slice(0, 10),
        content,
      };

      const result = await addAndIndexDocument(doc);
      res.status(201).json({
        ...result,
        stats: vectorDb.getStats(),
      });
    } catch (err) {
      res.status(500).json({ error: getSafeErrorMessage(err) });
    }
  });

  app.post('/api/documents/generate', async (req: Request, res: Response) => {
    try {
      const topic = validateNonEmptyString(req.body?.topic, 300);
      if (!topic) {
        res.status(400).json({ error: 'Please provide a runbook topic to generate.' });
        return;
      }

      const existing = readSourceDocuments();
      const nextId = getNextRunbookId(existing);
      const generated = await llmClient.generateSyntheticRunbook(topic, nextId);
      const result = await addAndIndexDocument(generated);

      res.status(201).json({
        ...result,
        stats: vectorDb.getStats(),
      });
    } catch (err) {
      res.status(500).json({ error: getSafeErrorMessage(err) });
    }
  });

  app.delete('/api/documents/:id', (req: Request, res: Response) => {
    try {
      const docId = String(req.params.id ?? '').trim();
      if (!/^[A-Za-z0-9_-]{2,32}$/.test(docId)) {
        res.status(400).json({ error: 'Invalid document ID format.' });
        return;
      }
      const result = removeDocumentAndVectors(docId);
      res.json({
        ...result,
        stats: vectorDb.getStats(),
      });
    } catch (err) {
      res.status(500).json({ error: getSafeErrorMessage(err) });
    }
  });

  app.get('/api/chunks', (req: Request, res: Response) => {
    try {
      const service = typeof req.query.service === 'string' ? req.query.service : undefined;
      const query = typeof req.query.q === 'string' ? req.query.q : undefined;
      const chunks = vectorDb.listChunks({ service, query });
      res.json({ chunks, total: chunks.length });
    } catch (err) {
      res.status(500).json({ error: getSafeErrorMessage(err) });
    }
  });

  app.post('/api/ingest', async (req: Request, res: Response) => {
    try {
      const rawStrategy = String(req.body?.strategy ?? 'structured').toLowerCase();
      const strategy: ChunkingStrategy = rawStrategy === 'fixed' ? 'fixed' : 'structured';
      const defaultSize = strategy === 'fixed' ? 520 : 1350;
      const defaultOverlap = strategy === 'fixed' ? 100 : 120;

      const rawChunkSize = Number(req.body?.chunkSize ?? defaultSize);
      const rawOverlap = Number(req.body?.chunkOverlap ?? defaultOverlap);
      const chunkSize = Number.isFinite(rawChunkSize)
        ? Math.max(250, Math.min(2500, rawChunkSize))
        : defaultSize;
      const chunkOverlap = Number.isFinite(rawOverlap)
        ? Math.max(0, Math.min(Math.floor(chunkSize / 2), rawOverlap))
        : defaultOverlap;

      const summary = await ingestAllDocuments({ chunkSize, chunkOverlap, strategy });
      res.json({
        summary,
        stats: vectorDb.getStats(),
      });
    } catch (err) {
      res.status(500).json({ error: getSafeErrorMessage(err) });
    }
  });

  app.post('/api/vector/search', async (req: Request, res: Response) => {
    try {
      const query = validateNonEmptyString(req.body?.query, 1000);
      if (!query) {
        res.status(400).json({ error: 'Query text is required.' });
        return;
      }

      await ensureVectorStorePopulated();

      const rawMode = String(req.body?.mode ?? 'hybrid').toLowerCase();
      const mode: 'baseline' | 'hybrid' = rawMode === 'baseline' ? 'baseline' : 'hybrid';
      const topK = Number.isFinite(Number(req.body?.topK))
        ? Math.max(1, Math.min(12, Number(req.body.topK)))
        : 5;
      const minScore = Number.isFinite(Number(req.body?.minScore))
        ? Math.max(0, Math.min(0.95, Number(req.body.minScore)))
        : 0.2;
      const serviceFilter =
        typeof req.body?.serviceFilter === 'string' ? req.body.serviceFilter : undefined;
      const severityFilter =
        typeof req.body?.severityFilter === 'string' ? req.body.severityFilter : undefined;

      const t0 = Date.now();
      const queryVector = await embeddingsClient.embedText(query);
      const embeddingLatencyMs = Date.now() - t0;


      const t1 = Date.now();
      const results =
        mode === 'hybrid'
          ? vectorDb.searchHybrid(queryVector, {
              queryText: query,
              topK,
              minScore,
              serviceFilter,
              severityFilter,
            })
          : vectorDb.search(queryVector, {
              topK,
              minScore,
              serviceFilter,
              severityFilter,
            });
      const searchLatencyMs = Date.now() - t1;

      res.json({
        query,
        mode,
        dimensions: queryVector.length,
        queryEmbeddingPreview: queryVector.slice(0, 8),
        embeddingLatencyMs,
        searchLatencyMs,
        results,
      });
    } catch (err) {
      res.status(500).json({ error: getSafeErrorMessage(err) });
    }
  });

  app.post('/api/rag/query', async (req: Request, res: Response) => {
    try {
      const query = validateNonEmptyString(req.body?.query, 2000);
      if (!query) {
        res.status(400).json({ error: 'Please enter a question.' });
        return;
      }

      await ensureVectorStorePopulated();

      const rawMode = String(req.body?.mode ?? 'selective').toLowerCase();
      const mode: RagMode =
        rawMode === 'baseline' || rawMode === 'hybrid' || rawMode === 'advanced' ? rawMode : 'selective';
      const topK = Number.isFinite(Number(req.body?.topK))
        ? Math.max(1, Math.min(10, Number(req.body.topK)))
        : 3;
      const minScore = Number.isFinite(Number(req.body?.minScore))
        ? Math.max(0, Math.min(0.95, Number(req.body.minScore)))
        : 0.25;
      const serviceFilter =
        typeof req.body?.serviceFilter === 'string' ? req.body.serviceFilter : undefined;
      const severityFilter =
        typeof req.body?.severityFilter === 'string' ? req.body.severityFilter : undefined;
      const compareDirect = Boolean(req.body?.compareDirect);

      const retrieval = await runRagRetrieval({
        query,
        mode,
        topK,
        minScore,
        serviceFilter,
        severityFilter,
        db: vectorDb,
      });

      const llmStart = Date.now();
      // If generation fails (missing key, quota), still return the retrieval trace for inspection.
      const ragPromise = llmClient
        .askWithRagContext(query, retrieval.retrievedChunks, retrieval.outOfDomainBlocked)
        .catch((err) => ({
          answer: `**Answer generation failed:** ${getSafeErrorMessage(err)}\n\nThe retrieved context is shown in the trace below.`,
          assembledPrompt: llmClient.buildRagPrompt(query, retrieval.retrievedChunks, retrieval.outOfDomainBlocked),
        }));

      let directAnswer: string | undefined;
      let directLatencyMs: number | undefined;

      if (compareDirect) {
        const directStart = Date.now();
        const [ragResult, directText] = await Promise.all([
          ragPromise,
          llmClient
            .askDirect(query)
            .catch((err) => `**Direct generation failed:** ${getSafeErrorMessage(err)}`)
            .then((txt) => {
              directLatencyMs = Date.now() - directStart;
              return txt;
            }),
        ]);
        const llmLatencyMs = Date.now() - llmStart;
        directAnswer = directText;

        const payload: RagQueryResponse = {
          ragAnswer: ragResult.answer,
          directAnswer,
          directLatencyMs,
          trace: {
            query,
            mode,
            embeddingDimensions: retrieval.embeddingDimensions,
            queryEmbeddingPreview: retrieval.queryEmbeddingPreview,
            embeddingLatencyMs: retrieval.embeddingLatencyMs,
            searchLatencyMs: retrieval.searchLatencyMs,
            rerankLatencyMs: retrieval.rerankLatencyMs,
            llmLatencyMs,
            topK,
            minScore,
            complexity: retrieval.complexity,
            subQueries: retrieval.subQueries,
            normalizedQuery: retrieval.normalizedQuery,
            extractedKeywords: retrieval.extractedKeywords,
            outOfDomainBlocked: retrieval.outOfDomainBlocked,
            rerankNotes: retrieval.rerankNotes,
            assembledPrompt: ragResult.assembledPrompt,
            retrievedChunks: retrieval.retrievedChunks,
          },
        };
        res.json(payload);
        return;
      }

      const ragResult = await ragPromise;
      const llmLatencyMs = Date.now() - llmStart;

      const payload: RagQueryResponse = {
        ragAnswer: ragResult.answer,
        trace: {
          query,
          mode,
          embeddingDimensions: retrieval.embeddingDimensions,
          queryEmbeddingPreview: retrieval.queryEmbeddingPreview,
          embeddingLatencyMs: retrieval.embeddingLatencyMs,
          searchLatencyMs: retrieval.searchLatencyMs,
          rerankLatencyMs: retrieval.rerankLatencyMs,
          llmLatencyMs,
          topK,
          minScore,
          complexity: retrieval.complexity,
          subQueries: retrieval.subQueries,
          normalizedQuery: retrieval.normalizedQuery,
          extractedKeywords: retrieval.extractedKeywords,
          outOfDomainBlocked: retrieval.outOfDomainBlocked,
          rerankNotes: retrieval.rerankNotes,
          assembledPrompt: ragResult.assembledPrompt,
          retrievedChunks: retrieval.retrievedChunks,
        },
      };
      res.json(payload);
    } catch (err) {
      res.status(500).json({ error: getSafeErrorMessage(err) });
    }
  });

  app.get('/api/eval/benchmark', (_req: Request, res: Response) => {
    try {
      res.json({ benchmark: loadEvalBenchmark() });
    } catch (err) {
      res.status(500).json({ error: getSafeErrorMessage(err) });
    }
  });

  app.get('/api/eval/results', (_req: Request, res: Response) => {
    try {
      res.json({ summary: loadEvalSummary() });
    } catch (err) {
      res.status(500).json({ error: getSafeErrorMessage(err) });
    }
  });

  app.post('/api/eval/run', async (_req: Request, res: Response) => {
    try {
      const summary = await runQuickEvaluation();
      res.json({ summary });
    } catch (err) {
      res.status(500).json({ error: getSafeErrorMessage(err) });
    }
  });

  app.get('/api/report', (_req: Request, res: Response) => {
    try {
      res.json({ markdown: loadReportMarkdown() });
    } catch (err) {
      res.status(500).json({ error: getSafeErrorMessage(err) });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Atlas RAG Studio listening on http://localhost:${PORT}`);
  });
}

const isEntry =
  process.argv[1] && path.basename(path.resolve(process.argv[1])) === 'server.ts';
if (isEntry) {
  startServer().catch((err) => {
    console.error('Fatal server startup error:', err);
    process.exit(1);
  });
}
