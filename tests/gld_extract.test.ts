import type { AddressInfo } from "node:net";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createPlatform } from "../src/gld/platform.js";
import { createGldServer } from "../src/gld/server.js";
import { docxXmlToText, extractText } from "../src/gld/services/extract.js";

// ---- fixtures built in code: a real .docx (zip) and a real PDF with a text layer

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content, "utf8");
    const data = deflateRawSync(raw);
    const n = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(raw), 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(raw), 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(n.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, n, data);
    centrals.push(central, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(centrals.length / 2, 8); end.writeUInt16LE(centrals.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
const DOC_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:r><w:t>TERMINATION OF EMPLOYMENT</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">Dear Ms Rao, </w:t></w:r><w:r><w:t>your notice period is 30 days &amp; ends on 14 January.</w:t></w:r></w:p>
<w:p><w:r><w:t>Clause</w:t></w:r><w:r><w:tab/><w:t>4.2</w:t></w:r><w:del><w:r><w:delText>removed words</w:delText></w:r></w:del></w:p>
</w:body></w:document>`;
const docx = () => zip({ "[Content_Types].xml": "<Types/>", "word/document.xml": DOC_XML });

function pdf(lines: string[]): Buffer {
  const stream = lines.length ? `BT /F1 12 Tf 72 720 Td 14 TL ${lines.map((l) => `(${l}) Tj T*`).join(" ")} ET` : "";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

describe("PDF and Word text extraction", () => {
  it("reads paragraphs, tabs and entities from a .docx, skipping deleted text", async () => {
    const out = await extractText("letter.docx", docx().toString("base64"));
    expect(out.kind).toBe("docx");
    expect(out.text).toBe("TERMINATION OF EMPLOYMENT\nDear Ms Rao, your notice period is 30 days & ends on 14 January.\nClause\t4.2");
    expect(out.truncated).toBe(false);
    expect(docxXmlToText("<w:p><w:r><w:t>a&#x2014;b&#233;</w:t></w:r></w:p>")).toBe("a—bé");
  });

  it("reads the text layer of a PDF", async () => {
    const out = await extractText("notice.pdf", pdf(["Show cause notice", "Reply within 7 days"]).toString("base64"));
    expect(out.kind).toBe("pdf");
    expect(out.pages).toBe(1);
    expect(out.text).toContain("Show cause notice");
    expect(out.text).toContain("Reply within 7 days");
  });

  it("explains scans, old .doc files, other types and broken files", async () => {
    await expect(extractText("scan.pdf", pdf([]).toString("base64"))).rejects.toThrow(/no selectable text/);
    await expect(extractText("old.doc", Buffer.from("anything").toString("base64"))).rejects.toThrow(/\.doc/);
    await expect(extractText("photo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64"))).rejects.toThrow(/Only PDF and Word/);
    await expect(extractText("fake.docx", Buffer.from("PK not a zip").toString("base64"))).rejects.toThrow(/valid Word/);
    await expect(extractText("bad.pdf", Buffer.from("%PDF-1.4 garbage").toString("base64"))).rejects.toThrow(/couldn't be read|no selectable text/);
    await expect(extractText("big.pdf", Buffer.alloc(10 * 1024 * 1024 + 1).toString("base64"))).rejects.toThrow(/10 MB/);
  });

  it("serves /extract to signed-in users only", async () => {
    const p = createPlatform({ claude: null, research: null });
    p.auth.createUser({ email: "u@x.example", name: "U", role: "customer", org_id: null, org_role: null, attorney_id: null, title: null, password: "a long password here" });
    const server = createGldServer({ platform: p, demo: false, bench: false });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
    const headers = { "content-type": "application/json", "x-gld-request": "1" };
    try {
      const body = JSON.stringify({ filename: "letter.docx", data_base64: docx().toString("base64") });
      expect((await fetch(`${base}/extract`, { method: "POST", headers, body })).status).toBe(401);
      const login = await fetch(`${base}/auth/login`, { method: "POST", headers, body: JSON.stringify({ email: "u@x.example", password: "a long password here" }) });
      const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
      const r = await fetch(`${base}/extract`, { method: "POST", headers: { ...headers, cookie }, body });
      expect(r.status).toBe(200);
      expect(((await r.json()) as { text: string }).text).toContain("notice period is 30 days");
    } finally {
      await new Promise((r) => server.close(r));
      p.close();
    }
  });
});
