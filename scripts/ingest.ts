import 'dotenv/config';
import { ingestAllDocuments } from '../server/ingestionService.ts';

/**
 * Step 5: Automated Data Preparation & Vector DB Population Script
 * Run with: npm run ingest
 */
async function main() {
  console.log('Starting automated RAG ingestion pipeline...');
  const start = Date.now();
  const result = await ingestAllDocuments({
    strategy: 'structured',
    chunkSize: 1350,
    chunkOverlap: 120,
  });
  const elapsed = Date.now() - start;

  console.log('Ingestion complete:');
  console.log(`- Strategy:            ${result.strategy}`);
  console.log(`- Documents processed: ${result.documentsProcessed}`);
  console.log(`- Chunks indexed:      ${result.chunksIndexed}`);
  console.log(`- Embedding dims:      ${result.dimensions}`);
  console.log(`- Elapsed time:        ${elapsed} ms`);
  console.log('- Vector DB saved to:  data/vector_store.json');
}

main().catch((err) => {
  console.error('Ingestion failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
