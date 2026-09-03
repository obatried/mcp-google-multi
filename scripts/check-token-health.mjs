#!/usr/bin/env node
// Daily health check: verify each account's refresh token still works by
// minting a fresh access token. On any failure, fire a macOS notification and
// drop a reminder (surfaces in the 8am digest). Does NOT re-auth — that needs
// the browser consent gate; see scripts/mint-prod-tokens.mjs.
import { google } from 'googleapis';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(PROJECT_ROOT, '.env'), quiet: true });
const REMINDERS_DIR = `${process.env.HOME}/.claude/state/reminders`;

function ts() { return new Date().toISOString().replace('T', ' ').slice(0, 19); }
function log(l) { process.stdout.write(`[${ts()}] ${l}\n`); }

function parseAccounts() {
  return (process.env.GOOGLE_ACCOUNTS ?? '').split(',').map(s => s.trim()).filter(Boolean).map(e => {
    const i = e.indexOf(':');
    return { alias: e.slice(0, i).trim(), email: e.slice(i + 1).trim() };
  });
}

async function checkAccount({ alias, email }) {
  const tokenPath = path.join(PROJECT_ROOT, 'tokens', alias, 'token.json');
  let refresh;
  try {
    refresh = JSON.parse(await fs.readFile(tokenPath, 'utf8')).refresh_token;
  } catch {
    return { alias, email, ok: false, reason: 'no token.json' };
  }
  if (!refresh) return { alias, email, ok: false, reason: 'no refresh_token in file' };
  const oauth = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET);
  oauth.setCredentials({ refresh_token: refresh });
  try {
    const { token } = await oauth.getAccessToken();
    if (!token) throw new Error('empty access token');
    return { alias, email, ok: true };
  } catch (e) {
    const msg = e?.response?.data?.error || e.message || 'unknown';
    return { alias, email, ok: false, reason: msg };
  }
}

function notify(title, body) {
  return new Promise(res => {
    execFile('osascript', ['-e', `display notification ${JSON.stringify(body)} with title ${JSON.stringify(title)} sound name "Basso"`], () => res());
  });
}

async function main() {
  const accounts = parseAccounts();
  if (!accounts.length) { log('no accounts in .env'); process.exit(2); }
  const results = await Promise.all(accounts.map(checkAccount));
  const failed = results.filter(r => !r.ok);
  for (const r of results) log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.alias.padEnd(12)} ${r.email}${r.ok ? '' : ' — ' + r.reason}`);

  if (failed.length) {
    const list = failed.map(f => `${f.alias} (${f.email}) — ${f.reason}`).join('; ');
    await notify('google-multi: token(s) need re-auth', `${failed.length} account(s): ${list}. Run mint-prod-tokens.mjs.`);
    try {
      await fs.mkdir(REMINDERS_DIR, { recursive: true });
      const day = ts().slice(0, 10);
      await fs.writeFile(path.join(REMINDERS_DIR, `google-multi-token-reauth-${day}.md`),
        `# google-multi tokens need re-auth (${day})\n\n${failed.length} account(s) failed token refresh:\n\n` +
        failed.map(f => `- **${f.alias}** (${f.email}) — ${f.reason}`).join('\n') +
        `\n\n**Fix:** \`cd ~/CC/mcp-google-multi && node scripts/mint-prod-tokens.mjs\`, then drive each consent in Chrome (Claude can do this). Delete this file once resolved.\n`);
    } catch (e) { log(`reminder write failed: ${e.message}`); }
    process.exit(1);
  }
  log(`all ${results.length} tokens healthy`);
  process.exit(0);
}
main().catch(e => { log(`crash: ${e.stack}`); process.exit(99); });
