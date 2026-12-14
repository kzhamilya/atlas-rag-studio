import 'dotenv/config';
import readline from 'readline';
import { ensureVectorStorePopulated } from '../server/ingestionService.ts';
import { llmClient } from '../server/llmClient.ts';
import { runRagRetrieval } from '../server/ragPipeline.ts';
import { RagMode } from '../server/types.ts';
import { vectorDb } from '../server/vectorDb.ts';

/**
 * Terminal RAG client.
 *   npm run cli                                   # interactive, selective mode
 *   npm run cli -- "What does ERR-CRT-5021 mean?"  # one-shot question
 *   RAG_MODE=hybrid npm run cli                   # pick another retrieval mode
 * Generation needs GEMINI_API_KEY; without it the CLI prints the retrieved context only.
 */
const MODE = (process.env.RAG_MODE?.trim() || 'selective') as RagMode;
const TOP_K = Number(process.env.RAG_TOP_K ?? 3);

async function answer(query: string): Promise<void> {
  const retrieval = await runRagRetrieval({ query, mode: MODE, topK: TOP_K, minScore: 0.25, db: vectorDb });
  console.log(`\n[Retrieved context · mode=${MODE} · ${retrieval.retrievedChunks.length}/${TOP_K} chunks]`);
  if (retrieval.outOfDomainBlocked) console.log(` (abstained) ${retrieval.rerankNotes ?? ''}`);
  for (const r of retrieval.retrievedChunks) {
    console.log(` - ${r.chunk.chunkId} | ${r.chunk.service} | score=${r.score.toFixed(3)}${r.rerankReason ? ` | ${r.rerankReason}` : ''}`);
  }
  if (!process.env.GEMINI_API_KEY?.trim()) {
    console.log('\n(GEMINI_API_KEY not set: skipping answer generation.)\n');
    return;
  }
  const { answer: text } = await llmClient.askWithRagContext(query, retrieval.retrievedChunks, retrieval.outOfDomainBlocked);
  console.log('\n[RAG Answer]');
  console.log(text);
  console.log('\n----------------------------------------\n');
}

async function main() {
  await ensureVectorStorePopulated();
  const stats = vectorDb.getStats();
  console.log(
    `Atlas RAG CLI ready (${stats.totalDocuments} docs, ${stats.totalChunks} chunks, ${stats.dimensions}d, ${stats.embeddingModel}).`
  );

  const oneShot = process.argv.slice(2).join(' ').trim();
  if (oneShot) {
    await answer(oneShot);
    return;
  }

  console.log('Type a question about internal runbooks, or "exit" to quit.\n');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const askLoop = () => {
    rl.question('SRE Query> ', async (input) => {
      const query = input.trim();
      if (!query || query.toLowerCase() === 'exit') {
        rl.close();
        return;
      }
      try {
        await answer(query);
      } catch (err) {
        console.error('Error:', err instanceof Error ? err.message : err);
      }
      askLoop();
    });
  };
  askLoop();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
