import { PDFDocument } from 'pdf-lib';

export interface PdfChunk {
  index: number;
  totalChunks: number;
  startPage: number;
  endPage: number;
  totalPages: number;
  label: string;
  blob: Blob;
}

const MAX_DIRECT_CHUNK_BYTES = 7 * 1024 * 1024;

export async function splitPdfIntoChunks(
  file: File,
  preferredPagesPerChunk = 2
): Promise<{ totalPages: number; chunks: PdfChunk[] }> {
  try {
    const buffer = await file.arrayBuffer();
    const srcDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const totalPages = srcDoc.getPageCount();

    if (totalPages <= 1) {
      return {
        totalPages: Math.max(1, totalPages),
        chunks: [
          {
            index: 0,
            totalChunks: 1,
            startPage: 1,
            endPage: 1,
            totalPages: Math.max(1, totalPages),
            label: 'Page 1 of 1',
            blob: file,
          },
        ],
      };
    }

    // If small PDF with <= 3 pages, send directly in 1 fast call
    if (totalPages <= preferredPagesPerChunk && file.size <= MAX_DIRECT_CHUNK_BYTES) {
      return {
        totalPages,
        chunks: [
          {
            index: 0,
            totalChunks: 1,
            startPage: 1,
            endPage: totalPages,
            totalPages,
            label: `Pages 1–${totalPages} of ${totalPages}`,
            blob: file,
          },
        ],
      };
    }

    const avgBytesPerPage = file.size / totalPages;
    let pagesPerChunk = preferredPagesPerChunk;
    if (avgBytesPerPage > 3 * 1024 * 1024) {
      pagesPerChunk = 1;
    } else if (avgBytesPerPage > 1.4 * 1024 * 1024) {
      pagesPerChunk = 2;
    }

    const rawSlices: Array<{ startPage: number; endPage: number; blob: Blob }> = [];

    for (let start = 0; start < totalPages; start += pagesPerChunk) {
      const endExclusive = Math.min(start + pagesPerChunk, totalPages);
      const indices: number[] = [];
      for (let p = start; p < endExclusive; p += 1) {
        indices.push(p);
      }

      const subDoc = await PDFDocument.create();
      const copied = await subDoc.copyPages(srcDoc, indices);
      copied.forEach((page) => subDoc.addPage(page));
      const bytes = await subDoc.save();
      const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });

      // If a multi-page slice is still very heavy (> 12 MB), split it 1 page at a time
      if (blob.size > 12 * 1024 * 1024 && indices.length > 1) {
        for (const singleIdx of indices) {
          const singleDoc = await PDFDocument.create();
          const [singlePage] = await singleDoc.copyPages(srcDoc, [singleIdx]);
          singleDoc.addPage(singlePage);
          const singleBytes = await singleDoc.save();
          rawSlices.push({
            startPage: singleIdx + 1,
            endPage: singleIdx + 1,
            blob: new Blob([new Uint8Array(singleBytes)], { type: 'application/pdf' }),
          });
        }
      } else {
        rawSlices.push({
          startPage: start + 1,
          endPage: endExclusive,
          blob,
        });
      }
    }

    const totalChunks = rawSlices.length;
    return {
      totalPages,
      chunks: rawSlices.map((s, idx) => ({
        index: idx,
        totalChunks,
        startPage: s.startPage,
        endPage: s.endPage,
        totalPages,
        label:
          s.startPage === s.endPage
            ? `Page ${s.startPage} of ${totalPages}`
            : `Pages ${s.startPage}–${s.endPage} of ${totalPages}`,
        blob: s.blob,
      })),
    };
  } catch {
    // Graceful fallback if PDF uses non-standard encryption/headers
    return {
      totalPages: 1,
      chunks: [
        {
          index: 0,
          totalChunks: 1,
          startPage: 1,
          endPage: 1,
          totalPages: 1,
          label: 'Full PDF',
          blob: file,
        },
      ],
    };
  }
}

export function splitTextIntoChunks(rawText: string, maxChars = 7500): string[] {
  const clean = rawText.trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const lines = clean.split(/\r?\n/);
  const chunks: string[] = [];
  let buffer = '';

  for (const line of lines) {
    if (buffer.length + line.length + 1 > maxChars && buffer.length > 0) {
      chunks.push(buffer.trim());
      buffer = line;
    } else {
      buffer = buffer ? `${buffer}\n${line}` : line;
    }
  }
  if (buffer.trim()) {
    chunks.push(buffer.trim());
  }
  return chunks;
}
