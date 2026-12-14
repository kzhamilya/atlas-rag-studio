import { ChunkingStrategy, SourceDocument } from './types.ts';

export interface TextChunkDraft {
  chunkId: string;
  docId: string;
  title: string;
  service: string;
  severity: SourceDocument['severity'];
  owner: string;
  tags: string[];
  section?: string;
  chunkIndex: number;
  totalChunks: number;
  text: string;
  charCount: number;
}

export interface ChunkOptions {
  chunkSize?: number;
  chunkOverlap?: number;
  strategy?: ChunkingStrategy;
}

/**
 * Baseline fixed-window paragraph chunker (Module 3 baseline).
 */
export function chunkDocumentFixed(
  doc: SourceDocument,
  options: ChunkOptions = {}
): TextChunkDraft[] {
  const chunkSize = options.chunkSize ?? 520;
  const chunkOverlap = options.chunkOverlap ?? 100;

  const normalizedContent = doc.content.replace(/\r\n/g, '\n').trim();
  if (!normalizedContent) return [];

  const paragraphs = normalizedContent.split(/\n{2,}/);
  const rawSegments: string[] = [];
  let buffer = '';

  for (const para of paragraphs) {
    const candidate = buffer ? `${buffer}\n\n${para}` : para;
    if (candidate.length <= chunkSize) {
      buffer = candidate;
    } else {
      if (buffer) {
        rawSegments.push(buffer.trim());
        const tail = buffer.slice(Math.max(0, buffer.length - chunkOverlap)).trim();
        buffer = tail ? `${tail}\n\n${para}` : para;
      } else {
        let start = 0;
        while (start < para.length) {
          const end = Math.min(para.length, start + chunkSize);
          rawSegments.push(para.slice(start, end).trim());
          if (end >= para.length) break;
          start = Math.max(0, end - chunkOverlap);
        }
        buffer = '';
      }
    }
  }

  if (buffer.trim()) {
    rawSegments.push(buffer.trim());
  }

  const totalChunks = rawSegments.length;
  return rawSegments.map((segment, index) => {
    const enrichedText = `[${doc.id}] ${doc.title} (Service: ${doc.service}, Severity: ${doc.severity})\n${segment}`;
    return {
      chunkId: `${doc.id}#chunk-${index + 1}`,
      docId: doc.id,
      title: doc.title,
      service: doc.service,
      severity: doc.severity,
      owner: doc.owner,
      tags: doc.tags,
      chunkIndex: index,
      totalChunks,
      text: enrichedText,
      charCount: enrichedText.length,
    };
  });
}

/**
 * Advanced Structure-Aware Markdown Section Chunker (Module 4 enhancement):
 * - Preserves `## Section` headers so each chunk carries semantic intent
 * - Protects fenced code blocks (```sql ... ```) from mid-block splitting
 * - Injects structured taxonomy metadata (service, severity, tags, owner)
 */
export function chunkDocumentStructured(
  doc: SourceDocument,
  options: ChunkOptions = {}
): TextChunkDraft[] {
  const maxSectionSize = options.chunkSize ?? 1350;
  const overlap = options.chunkOverlap ?? 120;

  const normalized = doc.content.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  // Split by Markdown H2 headings (`## ...`) while keeping the heading with its body
  const lines = normalized.split('\n');
  const sections: Array<{ heading: string; body: string }> = [];
  let currentHeading = 'Overview';
  let currentLines: string[] = [];

  for (const line of lines) {
    if (line.startsWith('## ')) {
      if (currentLines.join('\n').trim()) {
        sections.push({
          heading: currentHeading,
          body: currentLines.join('\n').trim(),
        });
      }
      currentHeading = line.slice(3).trim();
      currentLines = [line];
    } else {
      currentLines.push(line);
    }
  }
  if (currentLines.join('\n').trim()) {
    sections.push({
      heading: currentHeading,
      body: currentLines.join('\n').trim(),
    });
  }

  // Coalesce adjacent small sections up to maxSectionSize so related Symptom/Mitigation stay together
  const mergedSections: Array<{ heading: string; body: string }> = [];
  for (const sec of sections) {
    const prev = mergedSections[mergedSections.length - 1];
    if (prev && `${prev.body}\n\n${sec.body}`.length <= maxSectionSize) {
      prev.heading = `${prev.heading} / ${sec.heading}`;
      prev.body = `${prev.body}\n\n${sec.body}`;
    } else {
      mergedSections.push({ ...sec });
    }
  }

  const segmentList: Array<{ heading: string; text: string }> = [];

  for (const sec of mergedSections) {
    if (sec.body.length <= maxSectionSize) {
      segmentList.push({ heading: sec.heading, text: sec.body });
      continue;
    }

    // Split oversized section into code-fence-aware blocks
    const blocks: string[] = [];
    const secLines = sec.body.split('\n');
    let blockLines: string[] = [];
    let inFence = false;

    for (const l of secLines) {
      if (l.trim().startsWith('```')) {
        inFence = !inFence;
      }
      if (!inFence && l.trim() === '' && blockLines.length > 0) {
        blocks.push(blockLines.join('\n').trim());
        blockLines = [];
      } else {
        blockLines.push(l);
      }
    }
    if (blockLines.length > 0) {
      blocks.push(blockLines.join('\n').trim());
    }

    let buffer = '';
    for (const block of blocks) {
      const candidate = buffer ? `${buffer}\n\n${block}` : block;
      if (candidate.length <= maxSectionSize) {
        buffer = candidate;
      } else {
        if (buffer) {
          segmentList.push({ heading: sec.heading, text: buffer.trim() });
          const tail = buffer.slice(Math.max(0, buffer.length - overlap)).trim();
          buffer = tail ? `${tail}\n\n${block}` : block;
        } else {
          segmentList.push({ heading: sec.heading, text: block });
          buffer = '';
        }
      }
    }
    if (buffer.trim()) {
      segmentList.push({ heading: sec.heading, text: buffer.trim() });
    }
  }

  const totalChunks = segmentList.length;
  const tagLine = doc.tags.join(', ');

  return segmentList.map((seg, index) => {
    const header = `[${doc.id}] ${doc.title} | Service: ${doc.service} | Severity: ${doc.severity} | Section: ${seg.heading} | Owner: ${doc.owner} | Keywords: ${tagLine}`;
    const enrichedText = `${header}\n${seg.text}`;
    return {
      chunkId: `${doc.id}#chunk-${index + 1}`,
      docId: doc.id,
      title: doc.title,
      service: doc.service,
      severity: doc.severity,
      owner: doc.owner,
      tags: doc.tags,
      section: seg.heading,
      chunkIndex: index,
      totalChunks,
      text: enrichedText,
      charCount: enrichedText.length,
    };
  });
}

export function chunkDocument(
  doc: SourceDocument,
  options: ChunkOptions = {}
): TextChunkDraft[] {
  if (options.strategy === 'fixed') {
    return chunkDocumentFixed(doc, options);
  }
  return chunkDocumentStructured(doc, options);
}
