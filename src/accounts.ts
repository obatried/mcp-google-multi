import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
const tokenDir = path.resolve(__dirname, '..', 'tokens');

export interface AccountConfig {
  email: string;
  /** Display name for the From header (GOOGLE_ACCOUNT_NAMES); unset = bare address. */
  name?: string;
  tokenPath: string;
}

/**
 * Parse GOOGLE_ACCOUNT_NAMES: "alias1:Display Name,alias2:Other Name".
 * Scripts sending through the API get no name unless the From header carries one,
 * and Gmail shows a bare address (a spam-trust negative). Bad entries are skipped.
 */
export function parseAccountNames(raw: string | undefined): Record<string, string> {
  const names: Record<string, string> = Object.create(null);
  for (const entry of (raw ?? '').split(',')) {
    const i = entry.indexOf(':');
    if (i === -1) continue;
    const alias = entry.slice(0, i).trim();
    const name = entry.slice(i + 1).trim();
    if (alias && name) names[alias] = name;
  }
  return names;
}

/**
 * Parse accounts from the GOOGLE_ACCOUNTS env var.
 * Format: "alias1:email1,alias2:email2,..."
 * Example: "work:me@company.com,personal:me@gmail.com"
 */
function parseAccounts(): { aliases: [string, ...string[]]; configs: Record<string, AccountConfig> } {
  const raw = process.env.GOOGLE_ACCOUNTS;
  if (!raw || raw.trim() === '') {
    throw new Error(
      'GOOGLE_ACCOUNTS is not set. Define it in .env like:\n' +
        'GOOGLE_ACCOUNTS=work:user@company.com,personal:user@gmail.com',
    );
  }

  const configs: Record<string, AccountConfig> = {};
  const aliases: string[] = [];
  const names = parseAccountNames(process.env.GOOGLE_ACCOUNT_NAMES);

  for (const entry of raw.split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) {
      throw new Error(
        `Invalid account entry "${trimmed}". Expected format: alias:email`,
      );
    }

    const alias = trimmed.slice(0, colonIdx).trim();
    const email = trimmed.slice(colonIdx + 1).trim();

    if (!alias || !email) {
      throw new Error(
        `Invalid account entry "${trimmed}". Both alias and email are required.`,
      );
    }

    // Restrict alias to a safe charset so it can't escape `tokenDir` via path traversal
    // (e.g. "../../etc/passwd:foo@bar.com" in .env).
    if (!/^[a-zA-Z0-9_-]+$/.test(alias)) {
      throw new Error(
        `Invalid alias "${alias}". Allowed characters: letters, digits, underscore, hyphen.`,
      );
    }

    aliases.push(alias);
    configs[alias] = {
      email,
      ...(names[alias] ? { name: names[alias] } : {}),
      tokenPath: path.join(tokenDir, alias, 'token.json'),
    };
  }

  if (aliases.length === 0) {
    throw new Error('GOOGLE_ACCOUNTS must define at least one account.');
  }

  return { aliases: aliases as [string, ...string[]], configs };
}

const parsed = parseAccounts();

/** Tuple of account aliases (at least one) — usable with z.enum() */
export const ACCOUNTS = parsed.aliases;

/** Map of alias → { email, tokenPath } */
export const ACCOUNT_CONFIG = parsed.configs;

/** Valid account alias (string union isn't static, so tools use z.enum(ACCOUNTS)) */
export type Account = string;
