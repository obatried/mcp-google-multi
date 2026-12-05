#!/usr/bin/env node
// ⚠️ DEPRECATED (2026-05-28). Do not revive without rework.
// This attaches to the user's running Chrome over CDP (ws://127.0.0.1:9222) and
// screen-scrapes the OAuth consent flow. It is broken in the current environment:
//   1. Everyday Chrome runs without --remote-debugging-port, and Chrome 111+ 403s
//      the CDP WebSocket without --remote-allow-origins, so connectOverCDP fails.
//   2. The consent-page selectors are stale: the account tile is a
//      <div role=link data-identifier=EMAIL> (not <a>) and "Select all" is a
//      shadow-DOM checkbox (not <input>). The data-identifier / role-checkbox
//      fixes below are partial and untested end-to-end.
// It is also UNNECESSARY: the OAuth app is now published to production, so refresh
// tokens no longer expire on the 7-day Testing clock. For re-auth use
// `scripts/mint-prod-tokens.mjs`; for monitoring see `scripts/check-token-health.mjs`.
// The launchd job com.oba.google-multi-refresh has been booted out and disabled.
import { google } from 'googleapis';
import { chromium } from 'playwright';
import http from 'node:http';
import { URL } from 'node:url';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(PROJECT_ROOT, '.env'), quiet: true });

const BASE_SCOPES = [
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

const REDIRECT = 'http://localhost:4242/oauth2callback';
const CDP_PORT_FILE = `${process.env.HOME}/Library/Application Support/Google/Chrome/DevToolsActivePort`;

function ts() { return new Date().toISOString().replace('T', ' ').slice(0, 19); }
function log(line) { process.stdout.write(`[${ts()}] ${line}\n`); }

async function getCdpWsUrl() {
  const raw = await fs.readFile(CDP_PORT_FILE, 'utf8');
  const [port, browserPath] = raw.split('\n');
  return `ws://127.0.0.1:${port}${browserPath}`;
}

function parseAccounts() {
  const raw = process.env.GOOGLE_ACCOUNTS ?? '';
  return raw.split(',').map(s => s.trim()).filter(Boolean).map(entry => {
    const colonIdx = entry.indexOf(':');
    return { alias: entry.slice(0, colonIdx).trim(), email: entry.slice(colonIdx + 1).trim() };
  });
}

async function tryClick(page, locator, timeoutMs, _label) {
  try {
    await locator.waitFor({ state: 'visible', timeout: timeoutMs });
    await locator.click({ timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

async function refreshAccount(browser, alias, email) {
  const oauth = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    REDIRECT,
  );

  const state = randomBytes(32).toString('hex');
  const authUrl = oauth.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent select_account',
    scope: BASE_SCOPES,
    login_hint: email,
    state,
  });

  let resolveCode, rejectCode;
  const codePromise = new Promise((res, rej) => { resolveCode = res; rejectCode = rej; });

  const server = http.createServer((req, res) => {
    if (!req.url || !req.url.startsWith('/oauth2callback')) {
      res.writeHead(404); res.end(); return;
    }
    const params = new URL(req.url, 'http://localhost:4242').searchParams;
    if (params.get('state') !== state) {
      res.writeHead(400); res.end('state mismatch');
      rejectCode(new Error('OAuth state mismatch'));
      return;
    }
    const err = params.get('error');
    if (err) {
      res.writeHead(400); res.end(`Error: ${err}`);
      rejectCode(new Error(`OAuth error: ${err}`));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html><body><h2>OK — close this tab</h2><script>window.close()</script></body></html>');
    resolveCode(params.get('code'));
  });
  await new Promise((res, rej) => {
    server.once('error', rej);
    server.listen(4242, '127.0.0.1', res);
  });

  let page;
  try {
    const ctx = browser.contexts()[0];
    page = await ctx.newPage();
    await page.goto(authUrl, { waitUntil: 'load', timeout: 30000 });

    // Account chooser: when prompt=consent select_account, Google routes through
    // /v3/signin/accountchooser. The account tile is a <div role="link"> carrying
    // data-identifier="<email>" — NOT an <a>. Match the data attribute.
    await tryClick(page, page.locator(`[data-identifier="${email}"]`).first(), 8000, 'account tile');
    await tryClick(page, page.locator('button:has-text("Continue")').first(), 8000, 'warning continue');
    // "Select all" is a Material <div role="checkbox" aria-label="Select all">, not an <input>.
    await tryClick(page, page.locator('[role="checkbox"][aria-label="Select all"]'), 8000, 'select all');
    await tryClick(page, page.locator('button:has-text("Continue")').last(), 8000, 'consent continue');

    let code;
    try {
      code = await Promise.race([
        codePromise,
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout waiting for callback')), 45000)),
      ]);
    } catch (timeoutErr) {
      const shotPath = path.join(PROJECT_ROOT, 'tokens', `debug-${alias}-${Date.now()}.png`);
      try {
        await page.screenshot({ path: shotPath, fullPage: true });
        log(`  debug: url=${page.url()} screenshot=${shotPath}`);
      } catch (shotErr) {
        log(`  debug: screenshot failed: ${shotErr.message}`);
      }
      throw timeoutErr;
    }
    const { tokens } = await oauth.getToken(code);
    if (!tokens.refresh_token) throw new Error('no refresh_token returned (consent did not include offline access?)');

    const tokenPath = path.join(PROJECT_ROOT, 'tokens', alias, 'token.json');
    await fs.mkdir(path.dirname(tokenPath), { recursive: true });
    await fs.writeFile(tokenPath, JSON.stringify(tokens, null, 2), { mode: 0o600 });
    return { ok: true };
  } finally {
    if (page) { try { await page.close(); } catch { /* page may already be gone */ } }
    server.close();
  }
}

async function main() {
  const accounts = parseAccounts();
  if (!accounts.length) { log('no accounts in .env'); process.exit(2); }

  let browser;
  try {
    const wsUrl = await getCdpWsUrl();
    browser = await chromium.connectOverCDP(wsUrl);
  } catch (e) {
    log(`FAIL: cannot connect to Chrome over CDP (${e.message}). Is Chrome running with --remote-debugging-port=9222?`);
    process.exit(3);
  }

  let failures = 0;
  for (const { alias, email } of accounts) {
    try {
      await refreshAccount(browser, alias, email);
      log(`OK   ${alias.padEnd(12)} ${email}`);
    } catch (e) {
      failures += 1;
      log(`FAIL ${alias.padEnd(12)} ${email} — ${e.message}`);
    }
  }
  try { await browser.close(); } catch { /* browser may already be gone */ }
  process.exit(failures > 0 ? 1 : 0);
}

main().catch(e => { log(`crash: ${e.stack}`); process.exit(99); });
