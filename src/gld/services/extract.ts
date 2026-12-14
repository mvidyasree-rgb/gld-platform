// Text extraction for uploaded PDF and Word (.docx) files. GLD works on document text, so the
// browser sends the file once, the server returns its text, and only the text is kept.
// - .docx: a zip archive; word/document.xml is read with node:zlib (no extra dependency).
// - .pdf: unpdf (pdf.js). A scanned PDF has no text layer and is rejected with a clear message.
// - Legacy .doc (Word 97-2003) is binary and not supported: save as .docx or PDF.

import { inflateRawSync } from "node:zlib";
import { GldError } from "../core.js";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_TEXT_CHARS = 400_000;

export interface ExtractedText {
  text: string;
  kind: "pdf" | "docx" | "doc";
  pages?: number;
  truncated: boolean;
}

const CFB_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

export function kindOf(filename: string, bytes: Buffer): "pdf" | "docx" | "doc" | null {
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  if (bytes.subarray(0, 8).equals(CFB_MAGIC) && /\.doc$/i.test(filename)) return "doc";
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && /\.docx$/i.test(filename)) return "docx";
  return null;
}

/** Reads one file out of a zip archive using the central directory. */
export function readZipEntry(zip: Buffer, name: string): Buffer | null {
  // End of central directory: signature 0x06054b50, searched from the end (comment up to 64 KB).
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new GldError("validation", "This file isn't a valid Word document.");
  const entries = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < entries; n++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) break;
    const method = zip.readUInt16LE(p + 10);
    const compressed = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const entryName = zip.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    if (entryName === name) {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + compressed);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return inflateRawSync(data, { maxOutputLength: 50 * 1024 * 1024 });
      throw new GldError("validation", "This Word document uses an unsupported compression method.");
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()]!,
  );

/** Paragraph text from WordprocessingML: one line per <w:p>, tabs and line breaks kept. */
export function docxXmlToText(xml: string): string {
  const body = xml.replace(/<w:(?:delText|instrText)[^>]*>[\s\S]*?<\/w:(?:delText|instrText)>/g, ""); // deleted text and field codes
  const paragraphs = body.split(/<\/w:p>/);
  const lines = paragraphs.map((para) => {
    let out = "";
    for (const m of para.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:(?:br|cr)(?:\s[^>]*)?\/>/g)) {
      if (m[1] !== undefined) out += decode(m[1]);
      else out += m[0].startsWith("<w:tab") ? "\t" : "\n";
    }
    return out;
  });
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

async function pdfText(bytes: Buffer): Promise<{ text: string; pages: number }> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(bytes));
  } catch (error) {
    const msg = String((error as Error)?.message ?? error);
    if (/password/i.test(msg)) throw new GldError("validation", "This PDF is password-protected. Remove the password and upload it again.");
    throw new GldError("validation", "This PDF couldn't be read. It may be damaged.");
  }
  const { totalPages, text } = await extractText(pdf, { mergePages: false });
  const pages = (text as string[]).map((t) => t.replace(/[ \t]+\n/g, "\n").trim());
  return { text: pages.filter(Boolean).join("\n\n"), pages: totalPages };
}

/**
 * Best-effort text from a Word 97-2003 (.doc) file. The body text is stored as runs of
 * 8-bit or UTF-16 characters inside the compound file; this collects the readable runs that
 * look like prose (several words) and drops style and font tables. Layout is not preserved.
 */
export function legacyDocText(bytes: Buffer): string {
  const runs = (decoded: string) => (decoded.match(/[\p{L}\p{N}\p{P}\p{Zs}\r\n\t₹€£$%&+=/<>]{24,}/gu) ?? []).map((r) => r.replace(/\r/g, "\n").trim());
  const prose = (r: string) => r.split(/\s+/).length >= 4 && !/^(Normal|Default Paragraph Font|Table Normal|No List|Times New Roman|Calibri|Arial|Heading \d)/.test(r);
  const utf16 = runs(bytes.toString("utf16le")).filter(prose);
  const ansi = runs(bytes.toString("latin1")).filter(prose);
  const best = utf16.join("").length > ansi.join("").length ? utf16 : ansi;
  return [...new Set(best)].join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

export async function extractText(filename: string, base64: string): Promise<ExtractedText> {
  const bytes = Buffer.from(base64, "base64");
  if (!bytes.length) throw new GldError("validation", "The file is empty.");
  if (bytes.length > MAX_UPLOAD_BYTES) throw new GldError("validation", "Files can be up to 10 MB.");
  const kind = kindOf(filename, bytes);
  if (!kind && /\.doc$/i.test(filename)) throw new GldError("validation", "This isn't a valid Word (.doc) file. Save it as .docx or PDF and upload that.");
  if (!kind) throw new GldError("validation", "Only PDF and Word (.doc, .docx) files are converted here. Upload text files directly.");
  let text: string;
  let pages: number | undefined;
  if (kind === "doc") {
    text = legacyDocText(bytes);
  } else if (kind === "docx") {
    const xml = readZipEntry(bytes, "word/document.xml");
    if (!xml) throw new GldError("validation", "This file isn't a valid Word document.");
    text = docxXmlToText(xml.toString("utf8"));
  } else {
    ({ text, pages } = await pdfText(bytes));
  }
  if (!text.trim()) {
    throw new GldError(
      "validation",
      kind === "pdf" ? "This PDF has no selectable text. It's probably a scan. Use a PDF with a text layer, or paste the text." : kind === "doc" ? "No readable text was found in this older Word file. Save it as .docx or PDF and upload that." : "This Word document has no text.",
    );
  }
  const truncated = text.length > MAX_TEXT_CHARS;
  return { text: truncated ? text.slice(0, MAX_TEXT_CHARS) : text, kind, ...(pages ? { pages } : {}), truncated };
}
