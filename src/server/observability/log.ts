// Structured server logs with secret redaction. Anything logged passes through `redact` first, so an
// error that echoes a key, token or connection string never lands in Vercel logs verbatim.

const SECRET_PATTERNS: RegExp[] = [
  /\bsk_[A-Za-z0-9]{16,}\b/g, // ElevenLabs
  /\bAIza[0-9A-Za-z_-]{30,}\b/g, // Google API keys
  /\bAQ\.[0-9A-Za-z_-]{20,}\b/g, // Google AI Studio keys
  /\bGOCSPX-[0-9A-Za-z_-]{10,}\b/g, // Google OAuth client secrets
  /\bya29\.[0-9A-Za-z._-]{20,}\b/g, // Google access tokens
  /\b1\/\/[0-9A-Za-z_-]{20,}\b/g, // Google refresh tokens
  /\bnpg_[0-9A-Za-z]{8,}\b/g, // Neon passwords
  /postgres(?:ql)?:\/\/[^\s"']+/gi, // connection strings
  /\bBearer\s+[0-9A-Za-z._~+/=-]{16,}/gi,
  /\beyJ[0-9A-Za-z_-]{10,}\.[0-9A-Za-z._-]{10,}/g, // JWT/JWE
];

export function redact(text: string): string {
  return SECRET_PATTERNS.reduce((acc, re) => acc.replace(re, "[redacted]"), text);
}

export type LogFields = Record<string, string | number | boolean | null | undefined>;

export function logEvent(level: "info" | "warn" | "error", event: string, fields: LogFields = {}): void {
  const safe = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === "string" ? redact(v).slice(0, 1000) : v]));
  const line = JSON.stringify({ level, event, at: new Date().toISOString(), ...safe });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export function errorFields(error: unknown): LogFields {
  if (error instanceof Error) return { error: error.name, message: error.message, stack: error.stack?.split("\n").slice(0, 6).join(" | ") };
  return { error: "non-error", message: String(error) };
}
