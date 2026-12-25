const DANGEROUS_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const SAFE_URL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const MAX_JSON_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_NESTING_DEPTH = 16;

export function escapeHtml(input: string): string {
  return String(input ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function sanitizeUrl(rawUrl: string): string | null {
  try {
    const trimmed = String(rawUrl || "").trim();
    if (!trimmed) return null;
    const parsed = new URL(trimmed, window.location.origin);
    return SAFE_URL_PROTOCOLS.has(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}

export function sanitizeImageUrl(rawUrl: string): string {
  const safe = sanitizeUrl(rawUrl);
  if (!safe) return "";
  try {
    const u = new URL(safe);
    if (u.protocol === "https:" && u.hostname.endsWith("googleusercontent.com")) {
      return u.href;
    }
    return "";
  } catch {
    return "";
  }
}

export function stripDangerousKeys<T>(value: T, depth = 0): T {
  if (depth > MAX_NESTING_DEPTH) {
    throw new Error("ساختار داده بیش از حد تو در تو و نامعتبر است.");
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripDangerousKeys(item, depth + 1)) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const clean = Object.create(null) as Record<string, unknown>;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (DANGEROUS_KEYS.has(k)) continue;
      clean[k] = stripDangerousKeys(v, depth + 1);
    }
    return Object.assign({}, clean) as T;
  }
  return value;
}

export function safeJsonParse<T = unknown>(raw: string): T {
  const bytes = new TextEncoder().encode(raw).length;
  if (bytes > MAX_JSON_BYTES) {
    throw new Error("حجم فایل JSON بیش از حد مجاز (۵ مگابایت) است.");
  }
  const parsed: unknown = JSON.parse(raw);
  return stripDangerousKeys(parsed) as T;
}

export function renderSafeMarkdown(markdown: string): string {
  const escaped = escapeHtml(markdown || "").replace(/\r\n/g, "\n");
  const blocks = escaped.split(/\n{2,}/);

  const inlineFormat = (text: string): string => {
    let out = text;
    out = out.replace(/`([^`]+)`/g, '<code class="md-inline-code">$1</code>');
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    out = out.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, url: string) => {
      const safe = sanitizeUrl(url.replaceAll("&amp;", "&"));
      if (!safe) return label;
      return `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer nofollow" class="md-link">${label}</a>`;
    });
    return out;
  };

  return blocks
    .map((block) => {
      const trimmed = block.trim();
      if (!trimmed) return "";

      if (trimmed.startsWith("```") && trimmed.endsWith("```")) {
        const code = trimmed.replace(/^```[^\n]*\n?/, "").replace(/\n?```$/, "");
        return `<pre class="md-code-block"><code>${code}</code></pre>`;
      }
      if (/^###\s+/.test(trimmed)) return `<h3>${inlineFormat(trimmed.slice(4))}</h3>`;
      if (/^##\s+/.test(trimmed)) return `<h2>${inlineFormat(trimmed.slice(3))}</h2>`;
      if (/^#\s+/.test(trimmed)) return `<h1>${inlineFormat(trimmed.slice(2))}</h1>`;
      if (trimmed.startsWith("&gt; ")) {
        const quote = trimmed.replace(/^&gt;\s?/gm, "");
        return `<blockquote class="md-quote">${inlineFormat(quote).replace(/\n/g, "<br/>")}</blockquote>`;
      }

      const lines = trimmed.split("\n");
      if (lines.every((l) => /^[-*]\s+\[[ xX]\]\s+/.test(l))) {
        const items = lines
          .map((l) => {
            const checked = /^[-*]\s+\[[xX]\]/.test(l);
            const body = inlineFormat(l.replace(/^[-*]\s+\[[ xX]\]\s+/, ""));
            return `<div class="flex items-center gap-2 my-1"><span>${checked ? "&#9745;" : "&#9744;"}</span><span class="${checked ? "line-through opacity-55" : ""}">${body}</span></div>`;
          })
          .join("");
        return `<div>${items}</div>`;
      }

      if (lines.every((l) => /^[-*]\s+/.test(l))) {
        const items = lines.map((l) => `<li>${inlineFormat(l.replace(/^[-*]\s+/, ""))}</li>`).join("");
        return `<ul>${items}</ul>`;
      }

      return `<p>${inlineFormat(trimmed).replace(/\n/g, "<br/>")}</p>`;
    })
    .join("\n");
}

export function escapeCsvCell(value: unknown): string {
  let str = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replaceAll('"', '""')}"`;
}

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export interface EncryptedEnvelope {
  v: 1;
  alg: "AES-256-GCM";
  salt: string;
  iv: string;
  ciphertext: string;
}

export function isEncryptedEnvelope(obj: unknown): obj is EncryptedEnvelope {
  if (!obj || typeof obj !== "object") return false;
  const e = obj as Record<string, unknown>;
  return (
    e.v === 1 &&
    e.alg === "AES-256-GCM" &&
    typeof e.salt === "string" &&
    typeof e.iv === "string" &&
    typeof e.ciphertext === "string"
  );
}

const toBase64 = (buf: ArrayBuffer | Uint8Array): string => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
};

const fromBase64 = (b64: string): Uint8Array => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: 210_000, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptPayload(jsonText: string, passphrase: string): Promise<EncryptedEnvelope> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    new TextEncoder().encode(jsonText)
  );
  return {
    v: 1,
    alg: "AES-256-GCM",
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(cipher),
  };
}

export async function decryptPayload(envelope: EncryptedEnvelope, passphrase: string): Promise<string> {
  const salt = fromBase64(envelope.salt);
  const iv = fromBase64(envelope.iv);
  const key = await deriveAesKey(passphrase, salt);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    fromBase64(envelope.ciphertext) as BufferSource
  );
  return new TextDecoder().decode(plain);
}
