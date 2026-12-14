// Keys for encrypting stored documents (AES-256-GCM) and signing document URLs (HMAC).
// From GLD_DATA_KEY / GLD_URL_SECRET when set; otherwise generated once and kept in the
// (gitignored) data directory, or per process for in-memory databases. Never in source.

import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function keyFrom(value: string | undefined): Buffer | null {
  if (!value) return null;
  const buf = /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, "hex") : Buffer.from(value, "base64");
  if (buf.length !== 32) throw new Error("GLD_DATA_KEY / GLD_URL_SECRET must be 32 bytes (64 hex characters or base64).");
  return buf;
}

export class Secrets {
  readonly #dataKey: Buffer;
  readonly #urlKey: Buffer;
  readonly source: "environment" | "data-dir" | "ephemeral";

  constructor(dataDir: string | null, env: NodeJS.ProcessEnv = process.env) {
    const fromEnv = [keyFrom(env.GLD_DATA_KEY), keyFrom(env.GLD_URL_SECRET)];
    if (fromEnv[0] && fromEnv[1]) {
      [this.#dataKey, this.#urlKey] = fromEnv as [Buffer, Buffer];
      this.source = "environment";
      return;
    }
    if (dataDir) {
      const file = join(dataDir, "gld.keys.json");
      if (!existsSync(file)) writeFileSync(file, JSON.stringify({ data_key: randomBytes(32).toString("hex"), url_key: randomBytes(32).toString("hex") }), { mode: 0o600 });
      const k = JSON.parse(readFileSync(file, "utf8")) as { data_key: string; url_key: string };
      this.#dataKey = fromEnv[0] ?? Buffer.from(k.data_key, "hex");
      this.#urlKey = fromEnv[1] ?? Buffer.from(k.url_key, "hex");
      this.source = "data-dir";
      return;
    }
    this.#dataKey = fromEnv[0] ?? randomBytes(32);
    this.#urlKey = fromEnv[1] ?? randomBytes(32);
    this.source = "ephemeral";
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.#dataKey, iv);
    const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return `v1.${iv.toString("base64")}.${c.getAuthTag().toString("base64")}.${ct.toString("base64")}`;
  }
  decrypt(sealed: string): string {
    const [v, iv, tag, ct] = sealed.split(".");
    if (v !== "v1" || !iv || !tag || ct === undefined) throw new Error("Unreadable document content.");
    const d = createDecipheriv("aes-256-gcm", this.#dataKey, Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
  }

  /** Signature for a path that expires at `exp` (unix seconds) for one user. */
  sign(path: string, exp: number, userId: string): string {
    return createHmac("sha256", this.#urlKey).update(`${path}|${exp}|${userId}`).digest("base64url");
  }
  verify(path: string, exp: number, userId: string, sig: string, nowSec: number): boolean {
    if (!Number.isFinite(exp) || exp < nowSec) return false;
    const expected = Buffer.from(this.sign(path, exp, userId));
    const given = Buffer.from(sig);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }
}
