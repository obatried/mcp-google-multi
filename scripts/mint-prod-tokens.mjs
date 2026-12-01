#!/usr/bin/env node
// One-off: mint fresh (production, long-lived) refresh tokens for all accounts.
// Starts a callback server on :4242. The OAuth consent flow is driven externally
// (by Claude via chrome-devtools against the user's logged-in Chrome). As each
// code arrives, exchange + write tokens/<alias>/token.json. Exits when all done.
import { google } from 'googleapis';
import http from 'node:http';
import { URL } from 'node:url';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(PROJECT_ROOT, '.env'), quiet: true });

const REDIRECT = 'http://localhost:4242/oauth2callback';
const SCOPES = [
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/contacts',
  'https://www.googleapis.com/auth/webmasters',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/meetings.space.readonly',
];

function parseAccounts() {
  return (process.env.GOOGLE_ACCOUNTS ?? '').split(',').map(s => s.trim()).filter(Boolean).map(entry => {
    const i = entry.indexOf(':');
    return { alias: entry.slice(0, i).trim(), email: entry.slice(i + 1).trim() };
  });
}

// ONLY=alias1,alias2 mints just those accounts.
const only = (process.env.ONLY ?? '').split(',').map(s => s.trim()).filter(Boolean);
const all = parseAccounts();
const unknown = only.filter(o => !all.some(a => a.alias === o));
if (unknown.length) { console.error(`ONLY names unknown aliases: ${unknown.join(', ')}`); process.exit(1); }
const accounts = all.filter(a => !only.length || only.includes(a.alias));
const byState = new Map();
for (const a of accounts) {
  const oauth = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, REDIRECT);
  const state = randomBytes(16).toString('hex');
  const url = oauth.generateAuthUrl({ access_type: 'offline', prompt: 'consent select_account', scope: SCOPES, login_hint: a.email, state });
  byState.set(state, { ...a, oauth });
  console.log(`URL ${a.alias} ${a.email} ${url}`);
}

let remaining = accounts.length;
const server = http.createServer(async (req, res) => {
  if (!req.url || !req.url.startsWith('/oauth2callback')) { res.writeHead(404); res.end(); return; }
  const params = new URL(req.url, 'http://localhost:4242').searchParams;
  const entry = byState.get(params.get('state'));
  if (!entry) { res.writeHead(400); res.end('unknown state'); console.log('ERR unknown state'); return; }
  const err = params.get('error');
  if (err) { res.writeHead(400); res.end(err); console.log(`FAIL ${entry.alias} ${err}`); return; }
  try {
    const { tokens } = await entry.oauth.getToken(params.get('code'));
    if (!tokens.refresh_token) throw new Error('no refresh_token');
    const p = path.join(PROJECT_ROOT, 'tokens', entry.alias, 'token.json');
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, JSON.stringify(tokens, null, 2), { mode: 0o600 });
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<h2>OK — close this tab</h2><script>window.close()</script>');
    const exp = tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : '?';
    console.log(`OK ${entry.alias} refresh_token=${tokens.refresh_token.slice(0, 12)}… access_expiry=${exp}`);
  } catch (e) {
    res.writeHead(500); res.end(e.message);
    console.log(`FAIL ${entry.alias} ${e.message}`);
  }
  if (--remaining <= 0) { console.log('ALL DONE'); server.close(); process.exit(0); }
});
server.listen(4242, '127.0.0.1', () => console.log('SERVER ready on :4242'));
