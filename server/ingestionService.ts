import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { chunkDocument } from './chunker.ts';
import { embeddingsClient } from './embeddingsClient.ts';
import { ChunkingStrategy, SourceDocument, VectorChunk } from './types.ts';
import { LocalVectorDatabase, vectorDb } from './vectorDb.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const SOURCE_DOCS_PATH = path.resolve(DATA_DIR, 'source_documents.json');

export function readSourceDocuments(): SourceDocument[] {
  if (!fs.existsSync(SOURCE_DOCS_PATH)) {
    return [];
  }
  const raw = fs.readFileSync(SOURCE_DOCS_PATH, 'utf8');
  return JSON.parse(raw) as SourceDocument[];
}

export function sourceFingerprint(docs: SourceDocument[] = readSourceDocuments()): string {
  return crypto.createHash('sha256').update(JSON.stringify(docs)).digest('hex').slice(0, 16);
}

export function writeSourceDocuments(docs: SourceDocument[]): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpPath = `${SOURCE_DOCS_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(docs, null, 2), 'utf8');
  fs.renameSync(tmpPath, SOURCE_DOCS_PATH);
}

export function getNextRunbookId(docs: SourceDocument[]): string {
  let maxNum = 10;
  for (const doc of docs) {
    const match = /^RB-(\d+)$/i.exec(doc.id);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `RB-${String(maxNum + 1).padStart(3, '0')}`;
}

export async function buildVectorChunks(options?: {
  chunkSize?: number;
  chunkOverlap?: number;
  strategy?: ChunkingStrategy;
}): Promise<{ documentsProcessed: number; chunks: VectorChunk[] }> {
  const docs = readSourceDocuments();
  const strategy = options?.strategy ?? 'structured';
  const drafts = docs.flatMap((doc) =>
    chunkDocument(doc, {
      chunkSize: options?.chunkSize ?? (strategy === 'fixed' ? 520 : 1350),
      chunkOverlap: options?.chunkOverlap ?? (strategy === 'fixed' ? 100 : 120),
      strategy,
    })
  );

  if (drafts.length === 0) {
    return { documentsProcessed: 0, chunks: [] };
  }

  const embeddings = await embeddingsClient.embedBatch(drafts.map((d) => d.text));
  const now = new Date().toISOString();

  const chunks: VectorChunk[] = drafts.map((draft, i) => ({
    ...draft,
    embedding: embeddings[i],
    embeddingModel: embeddingsClient.model,
    indexedAt: now,
  }));

  return { documentsProcessed: docs.length, chunks };
}

export async function buildEphemeralVectorDb(
  strategy: ChunkingStrategy
): Promise<LocalVectorDatabase> {
  const { chunks } = await buildVectorChunks({ strategy });
  const tempDb = new LocalVectorDatabase(path.resolve(DATA_DIR, `.eval_${strategy}.tmp.json`));
  tempDb.replaceAll(chunks, embeddingsClient.model, strategy, false);
  return tempDb;
}

export async function ingestAllDocuments(options?: {
  chunkSize?: number;
  chunkOverlap?: number;
  strategy?: ChunkingStrategy;
}): Promise<{
  documentsProcessed: number;
  chunksIndexed: number;
  dimensions: number;
  strategy: ChunkingStrategy;
}> {
  const strategy = options?.strategy ?? 'structured';
  const { documentsProcessed, chunks } = await buildVectorChunks({
    ...options,
    strategy,
  });

  vectorDb.replaceAll(chunks, embeddingsClient.model, strategy, false);
  vectorDb.setSourceFingerprint(sourceFingerprint(), true);

  return {
    documentsProcessed,
    chunksIndexed: chunks.length,
    dimensions: chunks[0]?.embedding.length ?? 0,
    strategy,
  };
}

export async function addAndIndexDocument(doc: SourceDocument): Promise<{
  document: SourceDocument;
  chunksIndexed: number;
}> {
  const docs = readSourceDocuments();
  const filtered = docs.filter((d) => d.id !== doc.id);
  filtered.push(doc);
  writeSourceDocuments(filtered);

  const strategy = vectorDb.getStats().chunkingStrategy ?? 'structured';
  const drafts = chunkDocument(doc, { strategy });
  if (drafts.length === 0) {
    return { document: doc, chunksIndexed: 0 };
  }

  const embeddings = await embeddingsClient.embedBatch(drafts.map((d) => d.text));
  const now = new Date().toISOString();

  const chunks: VectorChunk[] = drafts.map((draft, i) => ({
    ...draft,
    embedding: embeddings[i],
    embeddingModel: embeddingsClient.model,
    indexedAt: now,
  }));

  vectorDb.upsertDocumentChunks(doc.id, chunks);
  vectorDb.setSourceFingerprint(sourceFingerprint(), true);
  return { document: doc, chunksIndexed: chunks.length };
}

export function removeDocumentAndVectors(docId: string): {
  deletedDoc: boolean;
  deletedChunks: number;
} {
  const docs = readSourceDocuments();
  const next = docs.filter((d) => d.id !== docId);
  const deletedDoc = next.length !== docs.length;
  if (deletedDoc) {
    writeSourceDocuments(next);
  }
  const deletedChunks = vectorDb.deleteDocumentChunks(docId);
  vectorDb.setSourceFingerprint(sourceFingerprint(), true);
  return { deletedDoc, deletedChunks };
}

let autoInitPromise: Promise<void> | null = null;

/**
 * Re-index when the store is empty, uses another chunking strategy, was embedded with a different
 * model than the active EMBEDDING_PROVIDER, or no longer matches data/source_documents.json.
 */
export async function ensureVectorStorePopulated(): Promise<void> {
  const stats = vectorDb.getStats();
  if (
    stats.totalChunks > 0 &&
    stats.chunkingStrategy === 'structured' &&
    stats.embeddingModel === embeddingsClient.model &&
    vectorDb.getSourceFingerprint() === sourceFingerprint()
  ) {
    return;
  }

  if (!autoInitPromise) {
    autoInitPromise = ingestAllDocuments({ strategy: 'structured' })
      .then((res) => {
        console.log(
          `[Atlas RAG] Indexed ${res.documentsProcessed} documents (${res.chunksIndexed} ${res.strategy} chunks, ${res.dimensions}d).`
        );
      })
      .finally(() => {
        autoInitPromise = null;
      });
  }

  return autoInitPromise;
}
