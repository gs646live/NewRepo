// OCR for photo uploads and scanned reports (06-MVP-BUILD-PLAN: "OCR … only for scanned/photo
// reports"). Uses Google Cloud Vision DOCUMENT_TEXT_DETECTION when GOOGLE_VISION_API_KEY is set.
// Without a key, photo uploads are saved and the user is pointed to the PDF route or to support.
// Photo-based results are always marked needs_review so every item is checked by the user.

import { type Line, toLines } from './extract.ts';

export function ocrConfigured(): boolean {
  return !!Deno.env.get('GOOGLE_VISION_API_KEY');
}

function b64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

interface Vertex {
  x?: number;
  y?: number;
}
interface Word {
  boundingBox?: { vertices?: Vertex[] };
  symbols?: Array<{ text: string }>;
}

export async function ocrImages(images: Uint8Array[]): Promise<Line[]> {
  const key = Deno.env.get('GOOGLE_VISION_API_KEY');
  if (!key) return [];
  const lines: Line[] = [];
  for (let start = 0; start < images.length; start += 8) {
    const batch = images.slice(start, start + 8);
    const res = await fetch(`https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: batch.map((img) => ({ image: { content: b64(img) }, features: [{ type: 'DOCUMENT_TEXT_DETECTION' }] })),
      }),
    });
    if (!res.ok) throw new Error(`OCR request failed (${res.status})`);
    const json = await res.json();
    (json.responses ?? []).forEach((r: Record<string, unknown>, i: number) => {
      const items: Array<{ x: number; y: number; w: number; size: number; str: string }> = [];
      const pages = ((r.fullTextAnnotation as Record<string, unknown> | undefined)?.pages ?? []) as Array<Record<string, unknown>>;
      for (const page of pages) {
        for (const block of (page.blocks ?? []) as Array<Record<string, unknown>>) {
          for (const para of (block.paragraphs ?? []) as Array<Record<string, unknown>>) {
            for (const word of (para.words ?? []) as Word[]) {
              const v = word.boundingBox?.vertices ?? [];
              const xs = v.map((p) => p.x ?? 0), ys = v.map((p) => p.y ?? 0);
              const x = Math.min(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
              const text = (word.symbols ?? []).map((s) => s.text).join('');
              if (!text) continue;
              // Image coordinates grow downward; the line builder expects PDF-style (upward) y.
              items.push({ x, y: -bottom, w: Math.max(...xs) - x, size: Math.max(6, bottom - top), str: text });
            }
          }
        }
      }
      lines.push(...toLines(items, start + i + 1));
    });
  }
  return lines;
}
