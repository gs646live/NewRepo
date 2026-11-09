// PDF rendering (pdf-lib, pure JS — runs in Supabase Edge Functions).
//
// Letters print on US Letter at 12 pt with the sender block at the top (03-LETTER-TEMPLATES.md).
// Nothing in a letter PDF — not even its metadata — names the app: the consumer is the author.

import { type PDFFont, PDFDocument, type PDFPage, rgb, StandardFonts } from 'npm:pdf-lib@1.17.1';
import type { ChecklistSection } from './templates.ts';
import type { LegalDocument } from './legal.ts';
import type { Bytes } from './crypto.ts';

const PAGE_W = 612;
const PAGE_H = 792;
const INK = rgb(0.08, 0.09, 0.11);
const MUTED = rgb(0.35, 0.38, 0.42);
const NAVY = rgb(0.07, 0.23, 0.37);

// Characters WinAnsi (the standard PDF fonts) can't encode, mapped to safe equivalents.
const FALLBACKS: Record<string, string> = {
  '→': '->', '←': '<-', '≤': '<=', '≥': '>=', '✓': 'x', '✔': 'x', '☐': '[ ]', '≈': '~', '−': '-', ' ': ' ',
  ' ': ' ', ' ': ' ', '‑': '-', '‒': '-',
};
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');

export function toWinAnsi(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.has(ch)) out += ch;
    else if (ch === '\t') out += '    ';
    else if (FALLBACKS[ch] !== undefined) out += FALLBACKS[ch];
    else if (code > 0xffff) out += ''; // emoji etc.
    else out += '?';
  }
  return out;
}

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
}

interface TextOpts {
  font?: PDFFont;
  size?: number;
  color?: ReturnType<typeof rgb>;
  indent?: number;
  /** Extra indent for wrapped continuation lines (hanging indent for numbered lists). */
  hanging?: number;
  leading?: number;
  align?: 'left' | 'center';
}

export class Writer {
  page!: PDFPage;
  y = 0;
  pages: PDFPage[] = [];

  constructor(
    public doc: PDFDocument,
    public fonts: Fonts,
    public margin = 72,
    public baseSize = 12,
  ) {
    this.newPage();
  }

  get width() {
    return PAGE_W - this.margin * 2;
  }

  newPage() {
    this.page = this.doc.addPage([PAGE_W, PAGE_H]);
    this.pages.push(this.page);
    this.y = PAGE_H - this.margin;
  }

  ensure(height: number) {
    if (this.y - height < this.margin) this.newPage();
  }

  space(h: number) {
    this.y -= h;
    if (this.y < this.margin) this.newPage();
  }

  wrap(text: string, font: PDFFont, size: number, width: number): string[] {
    const words = toWinAnsi(text).split(/ +/);
    const lines: string[] = [];
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      if (font.widthOfTextAtSize(word, size) <= width) {
        line = word;
      } else {
        // A single very long token (URL, tracking number): break it by characters.
        let chunk = '';
        for (const ch of word) {
          if (font.widthOfTextAtSize(chunk + ch, size) > width) {
            lines.push(chunk);
            chunk = ch;
          } else chunk += ch;
        }
        line = chunk;
      }
    }
    if (line || !lines.length) lines.push(line);
    return lines;
  }

  text(text: string, opts: TextOpts = {}) {
    const font = opts.font ?? this.fonts.regular;
    const size = opts.size ?? this.baseSize;
    const leading = opts.leading ?? size * 1.3;
    const indent = opts.indent ?? 0;
    const hanging = opts.hanging ?? 0;
    const first = this.wrap(text, font, size, this.width - indent);
    const lines = first.length > 1 && hanging
      ? [first[0], ...this.wrap(first.slice(1).join(' '), font, size, this.width - indent - hanging)]
      : first;
    lines.forEach((line, i) => {
      this.ensure(leading);
      this.y -= leading;
      const x = this.margin + indent + (i > 0 ? hanging : 0);
      const drawX = opts.align === 'center' ? (PAGE_W - font.widthOfTextAtSize(line, size)) / 2 : x;
      this.page.drawText(line, { x: drawX, y: this.y + leading - size, size, font, color: opts.color ?? INK });
    });
  }

  rule(color = rgb(0.8, 0.82, 0.85)) {
    this.ensure(10);
    this.y -= 6;
    this.page.drawLine({
      start: { x: this.margin, y: this.y },
      end: { x: PAGE_W - this.margin, y: this.y },
      thickness: 0.7,
      color,
    });
    this.y -= 6;
  }

  checkbox(text: string, size = 11) {
    const leading = size * 1.35;
    const lines = this.wrap(text, this.fonts.regular, size, this.width - 22);
    this.ensure(leading * Math.min(lines.length, 2));
    this.page.drawRectangle({
      x: this.margin + 2,
      y: this.y - leading + 1,
      width: 9,
      height: 9,
      borderColor: INK,
      borderWidth: 0.8,
    });
    lines.forEach((line) => {
      this.ensure(leading);
      this.y -= leading;
      this.page.drawText(line, { x: this.margin + 22, y: this.y + leading - size, size, font: this.fonts.regular, color: INK });
    });
    this.y -= 3;
  }

  footer(label: (i: number, n: number) => string, size = 9) {
    const n = this.pages.length;
    this.pages.forEach((p, i) => {
      const t = toWinAnsi(label(i + 1, n));
      if (!t) return;
      const w = this.fonts.regular.widthOfTextAtSize(t, size);
      p.drawText(t, { x: (PAGE_W - w) / 2, y: 36, size, font: this.fonts.regular, color: MUTED });
    });
  }
}

async function newDoc(meta: { title: string; author: string }) {
  const doc = await PDFDocument.create();
  doc.setTitle(toWinAnsi(meta.title));
  doc.setAuthor(toWinAnsi(meta.author));
  doc.setCreator(toWinAnsi(meta.author));
  doc.setProducer(toWinAnsi(meta.author));
  doc.setCreationDate(new Date());
  const fonts = {
    regular: await doc.embedFont(StandardFonts.TimesRoman),
    bold: await doc.embedFont(StandardFonts.TimesRomanBold),
    italic: await doc.embedFont(StandardFonts.TimesRomanItalic),
  };
  return { doc, fonts };
}

/** Draws a letter's rendered_body (see templates.ts) onto the writer. */
function drawLetterBody(w: Writer, body: string) {
  const leading = 14.4;
  for (const raw of body.replace(/\n+$/, '').split('\n')) {
    if (raw === '') {
      w.space(leading * 0.85);
      continue;
    }
    const numbered = /^(\d+)\.\s(.*)$/.exec(raw);
    if (numbered) {
      w.text(`${numbered[1]}. ${numbered[2]}`, { leading, hanging: 16 });
    } else if (raw.startsWith('  ')) {
      w.text(raw.trim(), { leading, indent: 18 });
    } else {
      w.text(raw, { leading });
    }
  }
}

export async function letterPdf(input: { body: string; consumerName: string }): Promise<Bytes> {
  const { doc, fonts } = await newDoc({ title: 'Letter', author: input.consumerName });
  const w = new Writer(doc, fonts, 64, 12);
  drawLetterBody(w, input.body);
  if (w.pages.length > 1) w.footer((i, n) => `${input.consumerName} — page ${i} of ${n}`);
  return new Uint8Array(await doc.save());
}

export interface BundleLetter {
  body: string;
  recipientName: string;
  recipientAddress: string[];
  itemLabel: string;
  letterLabel: string;
}

function drawChecklist(w: Writer, sections: ChecklistSection[]) {
  w.text('Mailing checklist', { font: w.fonts.bold, size: 15, color: NAVY });
  w.space(4);
  for (const s of sections) {
    w.space(6);
    w.text(s.title, { font: w.fonts.bold, size: 12 });
    w.space(2);
    for (const item of s.items) w.checkbox(item);
  }
}

/** "Download all letters": cover sheet + mailing checklist, then each letter on its own pages. */
export async function bundlePdf(input: {
  consumerName: string;
  dateLabel: string;
  letters: BundleLetter[];
  checklist: ChecklistSection[];
}): Promise<Bytes> {
  const { doc, fonts } = await newDoc({ title: 'Letters', author: input.consumerName });
  const w = new Writer(doc, fonts, 64, 12);
  w.text('Your letters — mailing list', { font: fonts.bold, size: 18, color: NAVY });
  w.text(`Prepared ${input.dateLabel} for ${input.consumerName}. Keep this page; don’t mail it.`, { size: 11, color: MUTED });
  w.rule();
  input.letters.forEach((l, i) => {
    w.ensure(90);
    w.text(`${i + 1}. ${l.letterLabel} — ${l.itemLabel}`, { font: fonts.bold, size: 12 });
    w.text(`Mail to: ${l.recipientName}`, { size: 11, indent: 16 });
    for (const line of l.recipientAddress) w.text(line, { size: 11, indent: 64 });
    w.space(6);
  });
  w.rule();
  drawChecklist(w, input.checklist);
  for (const l of input.letters) {
    w.newPage();
    drawLetterBody(w, l.body);
  }
  return new Uint8Array(await doc.save());
}

export interface ProofDispute {
  title: string;
  recipient: string;
  strategy: string;
  status: string;
  rows: Array<{ date: string; text: string }>;
}

/** Proof-of-work summary: every letter, date, deadline and outcome — the user's own record. */
export async function proofOfWorkPdf(input: {
  consumerName: string;
  generatedLabel: string;
  counters: { removed: number; inDispute: number; lettersSent: number };
  disputes: ProofDispute[];
  checklist: ChecklistSection[];
}): Promise<Bytes> {
  const { doc, fonts } = await newDoc({ title: 'Dispute history', author: input.consumerName });
  const w = new Writer(doc, fonts, 60, 11);
  w.text('Dispute history — proof of work', { font: fonts.bold, size: 18, color: NAVY });
  w.text(`${input.consumerName} · exported ${input.generatedLabel}`, { size: 11, color: MUTED });
  w.space(6);
  w.text(
    `Items removed: ${input.counters.removed}    Items still in dispute: ${input.counters.inDispute}    Letters sent: ${input.counters.lettersSent}`,
    { font: fonts.bold, size: 11 },
  );
  w.text('Outcomes are as you recorded them in the app.', { size: 10, color: MUTED });
  w.rule();
  if (!input.disputes.length) w.text('No letters have been mailed yet.');
  for (const d of input.disputes) {
    w.ensure(80);
    w.space(4);
    w.text(d.title, { font: fonts.bold, size: 13 });
    w.text(`${d.strategy} · to ${d.recipient} · ${d.status}`, { size: 10.5, color: MUTED });
    w.space(2);
    for (const r of d.rows) w.text(`${r.date}  —  ${r.text}`, { size: 10.5, indent: 12, hanging: 12 });
    w.space(4);
    w.rule();
  }
  w.newPage();
  drawChecklist(w, input.checklist);
  w.footer((i, n) => `Page ${i} of ${n}`);
  return new Uint8Array(await doc.save());
}

/** Legal documents (disclosure, contract, consent) — with the signature record when signed. */
export async function legalPdf(input: {
  document: LegalDocument;
  signature?: { name: string; signedAt: string; ip?: string | null; device?: string | null; docHash: string } | null;
  authorName: string;
}): Promise<Bytes> {
  const { document } = input;
  const { doc, fonts } = await newDoc({ title: document.title, author: input.authorName });
  const w = new Writer(doc, fonts, 64, 11.5);
  if (document.status === 'draft') {
    w.text(`DRAFT ${document.version} — for counsel review. Not for use with customers.`, {
      font: fonts.bold,
      size: 10,
      color: rgb(0.6, 0.38, 0.05),
    });
    w.space(6);
  }
  for (const line of document.body.split('\n')) {
    if (line.startsWith('# ')) {
      w.space(8);
      w.text(line.slice(2), { font: fonts.bold, size: 16, color: NAVY });
      w.space(4);
    } else if (line.startsWith('## ')) {
      w.space(6);
      w.text(line.slice(3), { font: fonts.bold, size: 12.5 });
    } else if (line.startsWith('- ')) {
      w.text(`•  ${line.slice(2)}`, { indent: 8, hanging: 10 });
    } else if (line.startsWith('!! ')) {
      w.space(8);
      w.text(line.slice(3), { font: fonts.bold, size: 13.5, leading: 18 });
      w.space(8);
    } else if (line.startsWith('> ')) {
      w.text(line.slice(2), { font: fonts.italic, color: MUTED });
    } else {
      w.text(line);
      w.space(3);
    }
  }
  if (input.signature) {
    w.space(10);
    w.rule();
    w.text('Electronic signature record', { font: fonts.bold, size: 12 });
    w.text(`Signed by typing the name: ${input.signature.name}`);
    w.text(`Signed at: ${input.signature.signedAt}`);
    if (input.signature.ip) w.text(`IP address: ${input.signature.ip}`);
    if (input.signature.device) w.text(`Device: ${input.signature.device}`);
    w.text(`Document: ${document.version} · SHA-256 ${input.signature.docHash}`, { size: 9, color: MUTED });
  }
  w.footer((i, n) => `${document.title} · ${document.version} · page ${i} of ${n}`);
  return new Uint8Array(await doc.save());
}
