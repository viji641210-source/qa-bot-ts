import path from "node:path";
import fs from "node:fs/promises";
import { Document } from "@langchain/core/documents";

const loaderCache = new Map<string, any>();

async function getLoader(type: string) {
  if (!loaderCache.has(type)) {
    switch (type) {
      case "pdf":
        const { PDFLoader } = await import("@langchain/community/document_loaders/fs/pdf");
        loaderCache.set(type, PDFLoader);
        break;
      case "docx":
        const { DocxLoader } = await import("@langchain/community/document_loaders/fs/docx");
        loaderCache.set(type, DocxLoader);
        break;
    }
  }
  return loaderCache.get(type);
}

export async function loadDocumentToString(filePath: string): Promise<string> {
  const ext = path.extname(filePath).toLowerCase();

  try {
    if (ext === ".pdf") {
      const PDFLoader = await getLoader("pdf");
      const loader = new PDFLoader(filePath, {
        parsedItemSeparator: "\n\n",
        splitPages: true
      });
      const pdfDocs = await loader.load();
      
      return pdfDocs
        .map((d: Document, i: number) => `[Page ${i + 1}]\n${d.pageContent.trim()}`)
        .join("\n\n---\n\n");
    }

    if (ext === ".docx") {
      const DocxLoader = await getLoader("docx");
      const docs = await new DocxLoader(filePath).load();
      
      return docs
        .map((d: Document) => d.pageContent.trim())
        .filter((content: string) => content.length > 0)
        .join("\n\n");
    }
    // Explicit TXT handling: normalize line endings and collapse repeated blank lines
    if (ext === ".txt") {
      const stats = await fs.stat(filePath);
      const raw = await fs.readFile(filePath, "utf8");

      if (stats.size > 1_000_000) {
        console.warn(`Large text file loaded: ${filePath} (${(stats.size / 1_000_000).toFixed(2)}MB)`);
      }

      // Normalize CRLF -> LF and collapse >2 consecutive newlines to two newlines
      const normalized = raw.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n");
      return normalized.trim();
    }

    // CSV handling: convert CSV into a human-readable text table (simple parser)
    if (ext === ".csv") {
      const stats = await fs.stat(filePath);
      const raw = await fs.readFile(filePath, "utf8");

      if (stats.size > 1_000_000) {
        console.warn(`Large CSV file loaded: ${filePath} (${(stats.size / 1_000_000).toFixed(2)}MB)`);
      }

      function parseCSV(text: string): string[] {
        // Basic RFC4180-ish parser that handles quoted fields with commas and newlines
        const rows: string[] = [];
        let cur = '';
        let inQuotes = false;
        for (let i = 0; i < text.length; i++) {
          const ch = text[i];
          const next = text[i + 1];

          if (ch === '"') {
            if (inQuotes && next === '"') {
              // Escaped quote
              cur += '"';
              i++; // skip next
              continue;
            }
            inQuotes = !inQuotes;
            continue;
          }

          if (ch === '\n' && !inQuotes) {
            rows.push(cur);
            cur = '';
            continue;
          }

          cur += ch;
        }
        // push last
        if (cur.length > 0) rows.push(cur);
        return rows;
      }

      const lines = parseCSV(raw);
      if (lines.length === 0) return '';

      // Split top line by commas (simple split, handles quoted fields already flattened)
      const header = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, ''));
      const maxRows = 200; // limit rows to keep document reasonably sized
      const rowsToShow = Math.min(lines.length - 1, maxRows);

      const bodies: string[] = [];
      for (let r = 1; r <= rowsToShow; r++) {
        const cols = lines[r].split(',').map(c => c.trim().replace(/^"|"$/g, ''));
        // Build a semi-colon separated key=value list for each row
        const pairs = header.map((h, i) => `${h || `col${i+1}`}=${cols[i] ?? ''}`);
        bodies.push(`Row ${r}: ${pairs.join('; ')}`);
      }

      if (lines.length - 1 > maxRows) {
        bodies.push(`... (${lines.length - 1 - maxRows} more rows truncated)`);
      }

      // Prepend header as a note
      const out = [`CSV Table (header: ${header.join(', ')})`, '---', ...bodies].join('\n');
      return out.trim();
    }

    // Plain text fallback for other/unknown extensions (optimized for large files)
    const stats = await fs.stat(filePath);
    const raw = await fs.readFile(filePath, "utf8");
    
    // For very large files, provide a warning in metadata
    if (stats.size > 1_000_000) { // > 1MB
      console.warn(`Large file loaded: ${filePath} (${(stats.size / 1_000_000).toFixed(2)}MB)`);
    }
    
    return raw.trim();
    
  } catch (error) {
    throw new Error(
      `Failed to load ${ext} file at ${filePath}: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}
