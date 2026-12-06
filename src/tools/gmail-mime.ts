import { randomBytes } from 'node:crypto';

/**
 * RFC 2047 encoded-word (`=?utf-8?B?...?=`) for non-ASCII header text.
 * Long values are split into multiple <=75-char encoded-words separated
 * by `\r\n ` (CRLF SPACE) per the RFC's folding rule.
 */
export function encodeHeaderValue(value: string): string {
  // Span includes control chars on purpose — testing for "is this entire
  // string ASCII?", not "is it printable?".
  // eslint-disable-next-line no-control-regex
  if (value === '' || /^[\x00-\x7F]*$/.test(value)) return value;
  const prefix = '=?utf-8?B?';
  const suffix = '?=';
  const maxInner = 75 - prefix.length - suffix.length;
  // base64 emits 4 output chars per 3 input bytes (always padded to a
  // multiple of 4). Round maxInner DOWN to a multiple of 4 first.
  const maxBytesPerChunk = Math.floor(maxInner / 4) * 3;

  // Iterate by codepoint so each chunk's bytes form a complete UTF-8
  // sequence — many MUAs decode encoded-words individually before joining,
  // so a mid-byte split would surface as U+FFFD in those clients.
  const chunks: string[] = [];
  let buffered: number[] = [];
  for (const char of value) {
    const charBytes = Array.from(Buffer.from(char, 'utf-8'));
    if (buffered.length + charBytes.length > maxBytesPerChunk && buffered.length > 0) {
      chunks.push(`${prefix}${Buffer.from(buffered).toString('base64')}${suffix}`);
      buffered = [];
    }
    buffered.push(...charBytes);
  }
  if (buffered.length > 0) {
    chunks.push(`${prefix}${Buffer.from(buffered).toString('base64')}${suffix}`);
  }
  return chunks.join('\r\n ');
}

/**
 * Encode an address-list header (To/Cc/Bcc/From). RFC 2047 forbids
 * encoded-words inside the addr-spec, so only the display name is encoded.
 */
/** From header value: "Name <addr>" when a display name is set, else the bare address. */
export function fromHeader(email: string, name?: string): string {
  const addr = email.replace(/[\r\n]/g, '').trim();
  const n = (name ?? '').replace(/[\r\n<>]/g, '').trim();
  if (!n) return addr;
  // RFC 5322: an ASCII name with specials (. , ( ) : " etc.) must be a quoted-string.
  // eslint-disable-next-line no-control-regex
  const ascii = /^[\x00-\x7F]*$/.test(n);
  const shown = ascii && /[()<>[\]:;@\\,."]/.test(n) ? `"${n.replace(/(["\\])/g, '\\$1')}"` : encodeHeaderValue(n);
  return `${shown} <${addr}>`;
}

export function encodeAddressHeader(value: string): string {
  if (value === '') return '';
  return value.split(',').map((part) => {
    const trimmed = part.trim();
    if (trimmed === '') return '';
    const m = trimmed.match(/^(.*?)<([^>]+)>$/);
    if (m) {
      const rawName = m[1].trim().replace(/^"(.*)"$/, '$1').trim();
      const addr = m[2].trim();
      if (rawName === '') return `<${addr}>`;
      return `${encodeHeaderValue(rawName)} <${addr}>`;
    }
    return trimmed;
  }).filter(Boolean).join(', ');
}

/**
 * RFC 5322 §2.3: CR and LF MUST only occur together as CRLF in bodies.
 * Normalize bare `\n` or `\r` to CRLF.
 */
export function normalizeBodyLineEndings(body: string): string {
  return body.replace(/\r\n|\r|\n/g, '\r\n');
}

/**
 * HTML twin of a plain-text body. Gmail shows a text/plain-only message with
 * hard breaks at ~75 columns, which phones re-wrap into ragged lines
 * (Parakeet email, 2026-10-29). An HTML part reflows to the screen.
 */
export function plainToHtml(body: string): string {
  const lines = body.split(/\r\n|\r|\n/).map((line) => {
    let out = '';
    let last = 0;
    for (const m of line.matchAll(URL_RE)) {
      const url = trimUrl(m[0]);
      out += escapeText(line.slice(last, m.index));
      out += `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`;
      last = m.index + url.length;
    }
    return out + escapeText(line.slice(last));
  });
  // One source line per MIME line, or a short-lined body still trips the 998-char limit.
  return `<div dir="ltr">${lines.join('<br>\r\n')}</div>`;
}

const URL_RE = /\bhttps?:\/\/[^\s<>"]+/gi;

function trimUrl(url: string): string {
  while (/[.,;:!?'\]")]$/.test(url)) {
    if (url.endsWith(')') && count(url, '(') >= count(url, ')')) break;
    url = url.slice(0, -1);
  }
  return url;
}

function count(s: string, ch: string): number {
  return s.split(ch).length - 1;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// HTML collapses runs of spaces; keep indentation and aligned columns.
function escapeText(s: string): string {
  return escapeHtml(s).replace(/\t/g, '    ').replace(/ {2}/g, ' &nbsp;');
}

/**
 * RFC 2046 §5.1.1 boundary token: 1-70 chars from a restricted set, no trailing space.
 * randomBytes hex output is only [0-9a-f], all of which are bcharsnospace.
 */
function generateMimeBoundary(): string {
  // 5-char prefix + 32 hex chars = 37 chars, well under the 70-char limit.
  return `=_gm_${randomBytes(16).toString('hex')}`;
}

// RFC 5322 caps a line at 998 chars; 8bit let one long paragraph or URL break it.
function toBase64Lines(text: string): string {
  return Buffer.from(text, 'utf-8').toString('base64').replace(/.{76}/g, '$&\r\n').replace(/\r\n$/, '');
}

/**
 * Build a multipart/alternative body so HTML-capable clients render the rich
 * version and plain clients fall back. Returns the header value AND the body.
 * Caller composes the full message: headers (including this Content-Type) + CRLF + body.
 */
export function buildMultipartAlternative(
  plainBody: string,
  htmlBody: string,
): { contentType: string; body: string } {
  const boundary = generateMimeBoundary();
  const parts = [
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    toBase64Lines(normalizeBodyLineEndings(plainBody)),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    toBase64Lines(normalizeBodyLineEndings(htmlBody)),
    `--${boundary}--`,
    '',
  ];
  return {
    contentType: `multipart/alternative; boundary="${boundary}"`,
    body: parts.join('\r\n'),
  };
}

/** True when `id` is an RFC 5322 msg-id like `<abc@host>` (brackets optional). */
export function isRfcMessageId(id: string): boolean {
  return /^<?[^<>\s@]+@[^<>\s@]+>?$/.test(id.trim());
}

/**
 * In-Reply-To / References values for a reply to a message whose own
 * Message-ID and References headers are given. Both must be real msg-ids:
 * a Gmail API id (e.g. `1a20fcf4bbfb0c02`) here makes the message
 * non-compliant, and the recipient's replies can bounce with
 * "Mail message is malformed" (RfcMessageNonCompliant).
 */
export function buildReplyHeaders(
  parentMessageId: string,
  parentReferences = '',
): { inReplyTo: string; references: string } {
  const id = parentMessageId.trim();
  const inReplyTo = id.startsWith('<') ? id : `<${id}>`;
  const refs = parentReferences.trim();
  return { inReplyTo, references: refs ? `${refs} ${inReplyTo}` : inReplyTo };
}
