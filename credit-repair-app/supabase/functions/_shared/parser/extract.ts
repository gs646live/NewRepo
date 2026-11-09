// PDF → lines of text with column cells, using pdf.js through unpdf (serverless build).

import { getDocumentProxy } from 'npm:unpdf@1.9.1';

export interface Line {
  page: number;
  /** Cells separated by wide horizontal gaps (columns). */
  cells: string[];
  /** Cells joined with two spaces. */
  text: string;
}

export type ExtractError = 'password_protected' | 'corrupt_file' | 'too_many_pages';

export interface Extracted {
  pageCount: number;
  lines: Line[];
  charCount: number;
}

export const MAX_PAGES = 30;

interface Item {
  x: number;
  y: number;
  w: number;
  size: number;
  str: string;
}

export class ExtractFailure extends Error {
  constructor(public code: ExtractError, message: string) {
    super(message);
  }
}

export async function extractLines(bytes: Uint8Array): Promise<Extracted> {
  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(bytes), { isEvalSupported: false, verbosity: 0 } as never);
  } catch (err) {
    const e = err as { name?: string; message?: string };
    if (e?.name === 'PasswordException' || /password/i.test(e?.message ?? '')) {
      throw new ExtractFailure('password_protected', 'The PDF is password-protected.');
    }
    throw new ExtractFailure('corrupt_file', 'The file could not be opened as a PDF.');
  }
  if (pdf.numPages > MAX_PAGES) throw new ExtractFailure('too_many_pages', `The PDF has ${pdf.numPages} pages.`);

  const lines: Line[] = [];
  let charCount = 0;
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const items: Item[] = [];
    for (const raw of content.items as Array<Record<string, unknown>>) {
      if (typeof raw.str !== 'string' || !raw.str.trim()) continue;
      const t = raw.transform as number[];
      const size = Math.max(1, Math.abs(t[3]) || Math.abs(t[0]) || 10);
      items.push({ x: t[4], y: t[5], w: Number(raw.width) || raw.str.length * size * 0.5, size, str: raw.str });
      charCount += raw.str.length;
    }
    lines.push(...toLines(items, p));
    page.cleanup();
  }
  await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.();
  return { pageCount: lines.length ? Math.max(...lines.map((l) => l.page)) : 0, lines, charCount };
}

/** Groups text items into lines by baseline, then splits each line into cells at wide gaps. */
export function toLines(items: Item[], page: number): Line[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Item[][] = [];
  for (const item of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0].y - item.y) <= Math.max(2, row[0].size * 0.45)) row.push(item);
    else rows.push([item]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const cells: string[] = [];
    let cell = '';
    let prev: Item | null = null;
    for (const item of row) {
      if (prev) {
        const gap = item.x - (prev.x + prev.w);
        if (gap > Math.max(10, prev.size * 1.6)) {
          cells.push(cell.trim());
          cell = '';
        } else if (gap > prev.size * 0.12 && !cell.endsWith(' ') && !item.str.startsWith(' ')) {
          cell += ' ';
        }
      }
      cell += item.str;
      prev = item;
    }
    cells.push(cell.trim());
    const clean = cells.map((c) => c.replace(/\s+/g, ' ').trim()).filter(Boolean);
    return { page, cells: clean, text: clean.join('  ') };
  }).filter((l) => l.cells.length > 0);
}
