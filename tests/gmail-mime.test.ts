import { describe, it, expect } from 'vitest';
import {
  encodeHeaderValue,
  encodeAddressHeader,
  normalizeBodyLineEndings,
  buildMultipartAlternative,
  plainToHtml,
  isRfcMessageId,
  buildReplyHeaders,
  fromHeader,
} from '../src/tools/gmail-mime.js';

describe('encodeHeaderValue', () => {
  it('returns empty input unchanged', () => {
    expect(encodeHeaderValue('')).toBe('');
  });

  it('returns ASCII input unchanged', () => {
    expect(encodeHeaderValue('Build complete')).toBe('Build complete');
  });

  it('returns ASCII with all printable specials unchanged', () => {
    const ascii = '!"#$%&\'()*+,-./0-9:;<=>?@A-Z[\\]^_`a-z{|}~';
    expect(encodeHeaderValue(ascii)).toBe(ascii);
  });

  it('encodes a single non-ASCII subject', () => {
    const got = encodeHeaderValue('Hello — world');
    expect(got).toMatch(/^=\?utf-8\?B\?[A-Za-z0-9+/=]+\?=$/);
    expect(decodeEncodedWord(got)).toBe('Hello — world');
  });

  it('encodes Arabic text', () => {
    const subject = 'مرحبا بالعالم';
    const got = encodeHeaderValue(subject);
    expect(decodeEncodedWord(got)).toBe(subject);
  });

  it('encodes emoji', () => {
    const subject = '🚀 Launch update';
    const got = encodeHeaderValue(subject);
    expect(decodeEncodedWord(got)).toBe(subject);
  });

  it('produces a single encoded-word for short non-ASCII input', () => {
    const got = encodeHeaderValue('Hello — world');
    expect(got.split('\r\n ')).toHaveLength(1);
  });

  it('splits long non-ASCII into multiple encoded-words separated by CRLF SPACE', () => {
    const subject = 'مرحبا بالعالم'.repeat(15);
    const got = encodeHeaderValue(subject);
    const parts = got.split('\r\n ');
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) {
      expect(p).toMatch(/^=\?utf-8\?B\?[A-Za-z0-9+/=]+\?=$/);
    }
    expect(parts.map(decodeEncodedWord).join('')).toBe(subject);
  });

  it('every encoded-word is at most 75 chars (RFC 2047 hard limit)', () => {
    const subject = 'مرحبا بالعالم'.repeat(20);
    const got = encodeHeaderValue(subject);
    for (const part of got.split('\r\n ')) {
      expect(part.length).toBeLessThanOrEqual(75);
    }
  });

  it('round-trips a wide variety of non-ASCII subjects without corruption', () => {
    const samples = [
      'Hello — world',
      'café résumé naïve',
      '日本語のテスト',
      '🎉 Party 🎉',
      'مرحبا بالعالم',
      'Mixed: Hello مرحبا 🌍',
      'A'.repeat(100) + ' — em-dash at the end',
    ];
    for (const s of samples) {
      const encoded = encodeHeaderValue(s);
      const decoded = encoded.split('\r\n ').map(decodeEncodedWord).join('');
      expect(decoded).toBe(s);
    }
  });
});

describe('encodeAddressHeader', () => {
  it('returns empty input unchanged', () => {
    expect(encodeAddressHeader('')).toBe('');
  });

  it('passes through a bare addr-spec', () => {
    expect(encodeAddressHeader('alice@example.com')).toBe('alice@example.com');
  });

  it('passes through a comma-separated list of bare addr-specs', () => {
    expect(encodeAddressHeader('a@x.com, b@y.com, c@z.com'))
      .toBe('a@x.com, b@y.com, c@z.com');
  });

  it('passes through a named address with an ASCII display name', () => {
    expect(encodeAddressHeader('Alice Smith <alice@example.com>'))
      .toBe('Alice Smith <alice@example.com>');
  });

  it('strips quotes around an ASCII display name', () => {
    expect(encodeAddressHeader('"Alice Smith" <alice@example.com>'))
      .toBe('Alice Smith <alice@example.com>');
  });

  it('encodes only the display name when it contains non-ASCII chars', () => {
    const got = encodeAddressHeader('"محمد" <m@example.com>');
    expect(got).toMatch(/^=\?utf-8\?B\?[A-Za-z0-9+/=]+\?= <m@example\.com>$/);
    const namePart = got.split(' <')[0];
    expect(decodeEncodedWord(namePart)).toBe('محمد');
  });

  it('leaves the addr-spec untouched even when encoding the display name', () => {
    const got = encodeAddressHeader('"محمد" <user+tag.something@sub.example.com>');
    expect(got).toMatch(/<user\+tag\.something@sub\.example\.com>$/);
  });

  it('handles mixed lists — bare, ASCII-named, and non-ASCII-named', () => {
    const got = encodeAddressHeader('Alice <a@x.com>, "محمد" <m@y.com>, c@z.com');
    const parts = got.split(', ');
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe('Alice <a@x.com>');
    expect(parts[1]).toMatch(/^=\?utf-8\?B\?.+\?= <m@y\.com>$/);
    expect(parts[2]).toBe('c@z.com');
  });

  it('handles an angle-bracketed-only address', () => {
    expect(encodeAddressHeader('<m@example.com>')).toBe('<m@example.com>');
  });

  it('skips empty entries from trailing/duplicate commas', () => {
    expect(encodeAddressHeader('a@x.com, , b@y.com,')).toBe('a@x.com, b@y.com');
  });
});

describe('normalizeBodyLineEndings', () => {
  it('returns empty input unchanged', () => {
    expect(normalizeBodyLineEndings('')).toBe('');
  });

  it('leaves an already-CRLF body unchanged', () => {
    expect(normalizeBodyLineEndings('a\r\nb\r\nc')).toBe('a\r\nb\r\nc');
  });

  it('converts bare LF to CRLF', () => {
    expect(normalizeBodyLineEndings('line1\nline2\n\nline3'))
      .toBe('line1\r\nline2\r\n\r\nline3');
  });

  it('converts bare CR to CRLF', () => {
    expect(normalizeBodyLineEndings('a\rb\rc')).toBe('a\r\nb\r\nc');
  });

  it('normalizes mixed CRLF + LF + CR', () => {
    expect(normalizeBodyLineEndings('a\r\nb\nc\rd')).toBe('a\r\nb\r\nc\r\nd');
  });

  it('preserves blank lines between paragraphs', () => {
    expect(normalizeBodyLineEndings('p1\n\np2\n\np3'))
      .toBe('p1\r\n\r\np2\r\n\r\np3');
  });

  it('does not double-encode an existing CRLF', () => {
    expect(normalizeBodyLineEndings('a\r\nb')).not.toContain('\r\r');
    expect(normalizeBodyLineEndings('a\r\nb')).not.toContain('\n\n');
  });
});

describe('buildMultipartAlternative', () => {
  it('returns a Content-Type with multipart/alternative and a boundary', () => {
    const { contentType } = buildMultipartAlternative('plain', '<p>html</p>');
    expect(contentType).toMatch(/^multipart\/alternative; boundary="[^"]+"$/);
  });

  it('uses a boundary token that meets RFC 2046 bcharsnospace', () => {
    const { contentType } = buildMultipartAlternative('p', 'h');
    const m = contentType.match(/boundary="([^"]+)"/);
    expect(m).not.toBeNull();
    expect(m![1]).toMatch(/^[A-Za-z0-9'()+_,\-./:=?]+$/);
    expect(m![1].length).toBeLessThanOrEqual(70);
  });

  it('emits boundary delimiters around both parts and a closing delimiter', () => {
    const { contentType, body } = buildMultipartAlternative('plain body', '<p>html body</p>');
    const boundary = contentType.match(/boundary="([^"]+)"/)![1];
    expect(body).toContain(`--${boundary}\r\nContent-Type: text/plain`);
    expect(body).toContain(`--${boundary}\r\nContent-Type: text/html`);
    const escaped = boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    expect(body.trimEnd()).toMatch(new RegExp(`--${escaped}--$`));
  });

  it('places plain part before html part (RFC 2046: clients render the last-listed preferred type)', () => {
    const { body } = buildMultipartAlternative('plain', '<p>html</p>');
    const plainIdx = body.indexOf('Content-Type: text/plain');
    const htmlIdx = body.indexOf('Content-Type: text/html');
    expect(plainIdx).toBeGreaterThan(-1);
    expect(htmlIdx).toBeGreaterThan(plainIdx);
  });

  it('normalizes line endings in both parts to CRLF', () => {
    const { body } = buildMultipartAlternative('p1\np2', '<p>h1</p>\n<p>h2</p>');
    const [plain, html] = decodeParts(body);
    expect(plain).toBe('p1\r\np2');
    expect(html).toBe('<p>h1</p>\r\n<p>h2</p>');
  });

  it('base64-encodes both parts so no MIME line passes 998 chars', () => {
    const long = 'https://example.com/?t=' + 'a'.repeat(2000) + ' café ✓';
    const { body } = buildMultipartAlternative(long, plainToHtml(long));
    expect(body.match(/Content-Transfer-Encoding: base64/g)).toHaveLength(2);
    expect(Math.max(...body.split('\r\n').map((l) => l.length))).toBeLessThanOrEqual(76);
    expect(decodeParts(body)[0]).toBe(long);
  });

  it('produces a unique boundary per call', () => {
    const a = buildMultipartAlternative('p', 'h').contentType;
    const b = buildMultipartAlternative('p', 'h').contentType;
    expect(a).not.toBe(b);
  });
});

function decodeEncodedWord(encoded: string): string {
  const m = encoded.match(/^=\?utf-8\?B\?([A-Za-z0-9+/=]+)\?=$/);
  if (!m) throw new Error(`Not a base64 encoded-word: ${encoded}`);
  return Buffer.from(m[1], 'base64').toString('utf-8');
}

describe('plainToHtml', () => {
  it('keeps line breaks as <br>, one source line per MIME line', () => {
    expect(plainToHtml('Hey Denny,\n\nLine one\nLine two')).toBe(
      '<div dir="ltr">Hey Denny,<br>\r\n<br>\r\nLine one<br>\r\nLine two</div>',
    );
  });

  it('never builds a MIME line longer than its longest source line plus markup', () => {
    const html = plainToHtml(('x'.repeat(70) + '\n').repeat(20));
    expect(Math.max(...html.split('\r\n').map((l) => l.length))).toBeLessThan(100);
  });

  it('normalizes CRLF and bare CR', () => {
    expect(plainToHtml('a\r\nb\rc')).toBe('<div dir="ltr">a<br>\r\nb<br>\r\nc</div>');
  });

  it('escapes markup so body text never renders as HTML', () => {
    expect(plainToHtml('<b>x</b> & "y"')).toBe(
      '<div dir="ltr">&lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot;</div>',
    );
  });

  it('links bare URLs without swallowing trailing punctuation', () => {
    expect(plainToHtml('Book: https://cal.com/oba11/chat.')).toBe(
      '<div dir="ltr">Book: <a href="https://cal.com/oba11/chat">https://cal.com/oba11/chat</a>.</div>',
    );
  });

  it('escapes & inside a linked URL', () => {
    expect(plainToHtml('https://x.com/a?b=1&c=2')).toBe(
      '<div dir="ltr"><a href="https://x.com/a?b=1&amp;c=2">https://x.com/a?b=1&amp;c=2</a></div>',
    );
  });

  it('links URLs wrapped in angle brackets or quotes', () => {
    expect(plainToHtml('<https://e.com/p> "https://e.com/q"')).toBe(
      '<div dir="ltr">&lt;<a href="https://e.com/p">https://e.com/p</a>&gt; &quot;<a href="https://e.com/q">https://e.com/q</a>&quot;</div>',
    );
  });

  it('keeps balanced parens in a URL, drops an unbalanced closing one', () => {
    expect(plainToHtml('(see https://w.org/F_(m))')).toBe(
      '<div dir="ltr">(see <a href="https://w.org/F_(m)">https://w.org/F_(m)</a>)</div>',
    );
  });

  it('links uppercase schemes', () => {
    expect(plainToHtml('HTTPS://E.COM')).toBe('<div dir="ltr"><a href="HTTPS://E.COM">HTTPS://E.COM</a></div>');
  });

  it('preserves indentation and aligned columns', () => {
    expect(plainToHtml('    - Child\nName  100')).toBe(
      '<div dir="ltr"> &nbsp; &nbsp;- Child<br>\r\nName &nbsp;100</div>',
    );
  });
});

function decodeParts(body: string): string[] {
  return body
    .split(/\r\n--[^\r\n]+/)
    .map((chunk) => chunk.split('\r\n\r\n')[1])
    .filter((b): b is string => !!b && /^[A-Za-z0-9+/=\r\n]+$/.test(b))
    .map((b) => Buffer.from(b.replace(/\r\n/g, ''), 'base64').toString('utf-8'));
}

describe('isRfcMessageId', () => {
  it('rejects a Gmail API id', () => {
    expect(isRfcMessageId('1a20fcf4bbfb0c02')).toBe(false);
  });
  it('accepts bracketed and bare msg-ids', () => {
    expect(isRfcMessageId('<CALDNfYs=vGg@mail.gmail.com>')).toBe(true);
    expect(isRfcMessageId('CALDNfYs=vGg@mail.gmail.com')).toBe(true);
  });
});

describe('buildReplyHeaders', () => {
  it('brackets a bare msg-id and uses it alone when there are no references', () => {
    expect(buildReplyHeaders('abc@x.com')).toEqual({ inReplyTo: '<abc@x.com>', references: '<abc@x.com>' });
  });
  it('appends the parent id to the parent references', () => {
    expect(buildReplyHeaders('<b@x.com>', '<a@x.com>')).toEqual({ inReplyTo: '<b@x.com>', references: '<a@x.com> <b@x.com>' });
  });
});

describe('fromHeader', () => {
  it('puts the display name in front of the address', () => {
    expect(fromHeader('oba@joinkumba.com', 'Obafemi Ajayi')).toBe('Obafemi Ajayi <oba@joinkumba.com>');
  });

  it('falls back to the bare address with no name', () => {
    expect(fromHeader('oba@joinkumba.com')).toBe('oba@joinkumba.com');
    expect(fromHeader('oba@joinkumba.com', '  ')).toBe('oba@joinkumba.com');
  });

  it('quotes an ASCII name with specials and drops CR/LF', () => {
    expect(fromHeader('a@b.com', 'Obafemi O. Ajayi')).toBe('"Obafemi O. Ajayi" <a@b.com>');
    expect(fromHeader('a@b.com', 'Ajayi, Oba')).toBe('"Ajayi, Oba" <a@b.com>');
    expect(fromHeader('a@b.com', 'Oba\r\nBcc: x@y.com')).toBe('"ObaBcc: x@y.com" <a@b.com>');
  });

  it('encodes a non-ASCII name', () => {
    expect(fromHeader('a@b.com', 'Zoë')).toMatch(/^=\?utf-8\?B\?[A-Za-z0-9+/=]+\?= <a@b\.com>$/);
  });
});
