// Secret masking for the snippet viewer.
//
// Pure string functions, deliberately kept out of lib/codeSnippets.ts so they
// carry no dependency on the Supabase client — that made them impossible to
// exercise outside a browser.
//
// Masking used to apply only when language === 'env', so the same API key
// pasted into a yaml/json/plaintext snippet rendered in full.

/**
 * Mask the values in a .env-style document while keeping keys, comments and
 * blank lines visible.
 *   API_KEY=abc123   ->   API_KEY=••••••••
 */
export function maskEnvValues(code: string): string {
  return code
    .split('\n')
    .map((line) => {
      const trimmed = line.trimStart();
      if (!trimmed || trimmed.startsWith('#')) return line;
      const match = line.match(/^(\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_.]*\s*=)(.*)$/);
      if (!match) return line;
      const [, keyPart, value] = match;
      return value.trim().length === 0 ? line : `${keyPart}••••••••`;
    })
    .join('\n');
}

/** Keys whose value should be hidden regardless of the snippet's language. */
const SECRET_KEY_RE = /(api[_\s-]?key|secret|password|passwd|pwd|token|auth|credential|private[_\s-]?key|access[_\s-]?key|client[_\s-]?secret|bearer|dsn|connection[_\s-]?string)/i;

/**
 * `key: value`, `key = value`, `"key": "value"` — covers env, yaml, json, ini
 * and most config-ish plaintext without parsing each format properly.
 */
const KEY_VALUE_RE = /^(\s*["']?)([A-Za-z_][\w.-]*)(["']?\s*[:=]\s*)(.+?)(,?\s*)$/;

/** True when a snippet looks like it holds credentials, whatever its language. */
export function looksLikeSecrets(code: string, language: string): boolean {
  if (language === 'env') return true;
  // Cap the scan: a huge file shouldn't stall the render to answer a yes/no.
  for (const line of code.split('\n', 400)) {
    const m = line.match(KEY_VALUE_RE);
    if (m && SECRET_KEY_RE.test(m[2]) && m[4].trim().replace(/["',]/g, '').length > 0) {
      return true;
    }
  }
  return false;
}

/**
 * Mask secret-looking values in any format. For `.env` every value is masked
 * (the whole file is secrets); elsewhere only keys matching SECRET_KEY_RE, so a
 * normal YAML config stays readable.
 */
export function maskSecrets(code: string, language: string): string {
  if (language === 'env') return maskEnvValues(code);

  return code
    .split('\n')
    .map((line) => {
      const trimmed = line.trimStart();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) return line;
      const m = line.match(KEY_VALUE_RE);
      if (!m) return line;
      const [, open, key, sep, value, tail] = m;
      if (!SECRET_KEY_RE.test(key)) return line;
      const bare = value.trim();
      if (!bare || bare === '""' || bare === "''") return line;
      // Preserve surrounding quotes so the file still parses when revealed.
      const quoted = /^["']/.test(bare) ? `${bare[0]}••••••••${bare[0]}` : '••••••••';
      return `${open}${key}${sep}${quoted}${tail}`;
    })
    .join('\n');
}

// ---------------------------------------------------------------------------
// Free text (Prompts cards, Notes list previews)
//
// Prompts and notes hold bare tokens ("glpat-…", "sbp_…") and loose
// "client secret - …" lines, which the key/value rules above never see.
// Over-masking a preview is cheap (Copy and the open note still have the real
// text); under-masking puts a key on screen in an office.

const MASK = '••••••••';

/** Well-known token shapes: keep the prefix so he can tell which key it is. */
const PREFIXED_TOKEN_RE =
  /\b(glpat|gldt|glptt|ghp|gho|ghu|ghs|ghr|github_pat|sbp|sk-ant|sk-proj|sk|rk_live|sk_live|xox[abposr]|GOCSPX|ya29|npm|hf|dop_v1|shpat)([-_.])[A-Za-z0-9_\-.]{10,}/g;
const AWS_KEY_RE = /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g;
const GOOGLE_KEY_RE = /\bAIza[0-9A-Za-z_-]{30,}/g;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
/** A long opaque run with digits and both cases: most generated keys. */
const OPAQUE_RUN_RE = /[A-Za-z0-9_\-+=]{32,}/g;
const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** "client secret - abc", "API key: abc", "TOKEN=abc" on one line of prose. */
const LOOSE_KEY_VALUE_RE =
  /^(\s*["']?)([A-Za-z_][\w .-]{0,40}?)(["']?\s*(?:[:=]|\s[-–]\s)\s*)(\S.*)$/;

function maskLine(line: string): string {
  const m = line.match(LOOSE_KEY_VALUE_RE);
  if (m && SECRET_KEY_RE.test(m[2])) return `${m[1]}${m[2]}${m[3]}${MASK}`;
  return line
    .replace(PREFIXED_TOKEN_RE, (_t, prefix: string, sep: string) => `${prefix}${sep}${MASK}`)
    .replace(AWS_KEY_RE, (_t, prefix: string) => `${prefix}${MASK}`)
    .replace(GOOGLE_KEY_RE, `AIza${MASK}`)
    .replace(JWT_RE, `eyJ${MASK}`)
    .replace(OPAQUE_RUN_RE, (run) => {
      if (UUID_RE.test(run) || run.includes(MASK)) return run;
      const opaque = /\d/.test(run) && /[a-z]/.test(run) && /[A-Z]/.test(run);
      return opaque ? MASK : run;
    });
}

/** Mask secret-looking parts of plain text, line by line. */
export function maskSecretsInText(text: string): string {
  if (!text) return text;
  return text.split('\n').map(maskLine).join('\n');
}

/**
 * The same for sanitized preview HTML: only the text between tags is touched,
 * so markup and attributes come through unchanged.
 */
export function maskSecretsInHtml(html: string): string {
  if (!html) return html;
  return html
    .split(/(<[^>]*>)/)
    .map((part) => (part.startsWith('<') ? part : maskSecretsInText(part)))
    .join('');
}

// Personal numbers, masked in PREVIEWS only (a list row, a dashboard card); the
// editor always shows the full text. PAN shape: 5 letters, 4 digits, 1 letter.
const PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
// 9+ digits, spaces or dashes allowed between them: account and card numbers.
// Phone numbers get masked too (an accepted cost); a YYYY-MM-DD date has 8 and stays.
const LONG_NUMBER_RE = /\d(?:[ -]?\d){8,}/g;

// Long opaque ids, masked WHOLE (masking only the digits left an id's tail readable):
// Google OAuth client ids, and any 20+ character run that mixes letters and digits.
const GOOGLE_CLIENT_ID_RE = /\b[\w-]+\.apps\.googleusercontent\.com\b/g;
const OPAQUE_ID_RE = /\b[A-Za-z0-9_]{20,}\b/g;
const maskOpaqueId = (run: string) => (/\d/.test(run) && /[A-Za-z]/.test(run) ? MASK : run);

/** maskSecretsInText, plus long ids and ID / account numbers: for one-glance previews only. */
export function maskPreviewText(text: string): string {
  if (!text) return text;
  return maskSecretsInText(text)
    .replace(GOOGLE_CLIENT_ID_RE, MASK)
    .replace(OPAQUE_ID_RE, maskOpaqueId)
    .replace(PAN_RE, MASK)
    .replace(LONG_NUMBER_RE, MASK);
}

/** maskPreviewText for preview HTML: only the text between tags is touched. */
export function maskPreviewHtml(html: string): string {
  if (!html) return html;
  return html
    .split(/(<[^>]*>)/)
    .map((part) => (part.startsWith('<') ? part : maskPreviewText(part)))
    .join('');
}

// ---------------------------------------------------------------------------
// Where the secrets are, for blurring in place (the Notes editor). The same rules as
// maskPreviewText, returned as [start, end) offsets in the ORIGINAL text instead of a
// masked copy, so the text itself never changes. A token's known prefix ("glpat-",
// "AKIA") stays readable, as in the preview.

type Range = [number, number];

function lineSecretRanges(line: string): Range[] {
  const out: Range[] = [];
  const m = line.match(LOOSE_KEY_VALUE_RE);
  if (m && SECRET_KEY_RE.test(m[2])) {
    out.push([m[1].length + m[2].length + m[3].length, line.length]);
    return out;
  }
  const add = (re: RegExp, keep: (x: RegExpMatchArray) => number | null) => {
    for (const x of line.matchAll(re)) {
      const k = keep(x);
      if (k !== null && x.index !== undefined) out.push([x.index + k, x.index + x[0].length]);
    }
  };
  const mixedCase = (s: string) => /\d/.test(s) && /[a-z]/.test(s) && /[A-Z]/.test(s);
  add(PREFIXED_TOKEN_RE, (x) => x[1].length + x[2].length);
  add(AWS_KEY_RE, (x) => x[1].length);
  add(GOOGLE_KEY_RE, () => 4);
  add(JWT_RE, () => 3);
  add(OPAQUE_RUN_RE, (x) => (!UUID_RE.test(x[0]) && mixedCase(x[0]) ? 0 : null));
  add(GOOGLE_CLIENT_ID_RE, () => 0);
  add(OPAQUE_ID_RE, (x) => (/\d/.test(x[0]) && /[A-Za-z]/.test(x[0]) ? 0 : null));
  add(PAN_RE, () => 0);
  add(LONG_NUMBER_RE, () => 0);
  return out;
}

/** The secret-looking parts of `text` (line by line), merged and sorted. */
export function secretRanges(text: string): Range[] {
  if (!text) return [];
  const all: Range[] = [];
  let at = 0;
  for (const line of text.split('\n')) {
    for (const [a, b] of lineSecretRanges(line)) if (b > a) all.push([at + a, at + b]);
    at += line.length + 1;
  }
  all.sort((p, q) => p[0] - q[0]);
  const merged: Range[] = [];
  for (const r of all) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}
