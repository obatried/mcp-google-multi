import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { google } from 'googleapis';
import { ACCOUNTS } from '../accounts.js';
import type { Account } from '../accounts.js';
import { getClient } from '../client.js';
import { handleGoogleApiError } from './_errors.js';

const accountEnum = z.enum(ACCOUNTS);

const scriptIdSchema = z
  .string()
  .describe('Apps Script project id (the long id in script.google.com/home/projects/<scriptId>/edit)');

export function registerAppsScriptTools(server: McpServer): void {
  // ─── Content ─────────────────────────────────────────────

  server.registerTool(
    'script_get_content',
    {
      description: 'Read every file (code, HTML, appsscript.json manifest) of an Apps Script project. Use before script_update_content so you send the full file set back.',
      inputSchema: {
        account: accountEnum.describe('Google account alias'),
        scriptId: scriptIdSchema,
        versionNumber: z.number().int().min(1).optional().describe('Read a saved version instead of the current HEAD'),
      },
    },
    async ({ account, scriptId, versionNumber }) => {
      try {
        const auth = await getClient(account as Account);
        const script = google.script({ version: 'v1', auth });
        const res = await script.projects.getContent({ scriptId, versionNumber });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(res.data, null, 2) }],
        };
      } catch (error: any) {
        return handleAppsScriptError(error, account as Account);
      }
    },
  );

  server.registerTool(
    'script_update_content',
    {
      description: 'Replace the HEAD content of an Apps Script project (same as pasting code and saving in the editor). REPLACES THE WHOLE FILE SET: any file you leave out is deleted, so start from script_get_content and always include appsscript.json. Live deployments do not change until you create a version and point a deployment at it.',
      inputSchema: {
        account: accountEnum.describe('Google account alias'),
        scriptId: scriptIdSchema,
        files: z
          .array(z.object({
            name: z.string().describe('File name without extension, e.g. "Code" or "appsscript"'),
            type: z.enum(['SERVER_JS', 'HTML', 'JSON']).describe('SERVER_JS for .gs, HTML for .html, JSON for the appsscript manifest'),
            source: z.string().describe('Full file contents'),
          }))
          .min(1)
          .describe('Complete file set for the project'),
        allowDelete: z.boolean().optional().describe('Set true only to deliberately delete files that exist in HEAD but are left out of files'),
      },
    },
    async ({ account, scriptId, files, allowDelete }) => {
      try {
        if (!files.some(f => f.name === 'appsscript' && f.type === 'JSON')) {
          return {
            content: [{ type: 'text' as const, text: JSON.stringify({ error: 'files must include the appsscript JSON manifest; the API rejects a project without it' }) }],
            isError: true as const,
          };
        }
        const auth = await getClient(account as Account);
        const script = google.script({ version: 'v1', auth });
        if (!allowDelete) {
          const head = await script.projects.getContent({ scriptId });
          const keep = new Set(files.map(f => f.name));
          const dropped = (head.data.files ?? []).map(f => f.name).filter(n => n && !keep.has(n));
          if (dropped.length) {
            return {
              content: [{ type: 'text' as const, text: JSON.stringify({ error: `these HEAD files are missing from files and would be deleted: ${dropped.join(', ')}. Include them, or pass allowDelete: true to delete them.` }) }],
              isError: true as const,
            };
          }
        }
        const res = await script.projects.updateContent({ scriptId, requestBody: { files } });
        const summary = (res.data.files ?? []).map(f => ({ name: f.name, type: f.type, bytes: f.source?.length ?? 0, updateTime: f.updateTime }));
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ scriptId: res.data.scriptId, files: summary }, null, 2) }],
        };
      } catch (error: any) {
        return handleAppsScriptError(error, account as Account);
      }
    },
  );

  // ─── Versions ────────────────────────────────────────────

  server.registerTool(
    'script_create_version',
    {
      description: 'Snapshot the current HEAD content of an Apps Script project as a new immutable version (needed before a deployment can serve new code).',
      inputSchema: {
        account: accountEnum.describe('Google account alias'),
        scriptId: scriptIdSchema,
        description: z.string().optional().describe('Version note'),
      },
    },
    async ({ account, scriptId, description }) => {
      try {
        const auth = await getClient(account as Account);
        const script = google.script({ version: 'v1', auth });
        const res = await script.projects.versions.create({ scriptId, requestBody: { description } });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(res.data, null, 2) }],
        };
      } catch (error: any) {
        return handleAppsScriptError(error, account as Account);
      }
    },
  );

  // ─── Deployments ─────────────────────────────────────────

  server.registerTool(
    'script_list_deployments',
    {
      description: 'List deployments of an Apps Script project, with each deployment id, the version it serves, and web app / API executable entry points (URLs).',
      inputSchema: {
        account: accountEnum.describe('Google account alias'),
        scriptId: scriptIdSchema,
        pageToken: z.string().optional().describe('nextPageToken from a previous call'),
      },
    },
    async ({ account, scriptId, pageToken }) => {
      try {
        const auth = await getClient(account as Account);
        const script = google.script({ version: 'v1', auth });
        const res = await script.projects.deployments.list({ scriptId, pageSize: 50, pageToken });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(res.data, null, 2) }],
        };
      } catch (error: any) {
        return handleAppsScriptError(error, account as Account);
      }
    },
  );

  server.registerTool(
    'script_create_deployment',
    {
      description: 'Create a NEW deployment of an Apps Script version. A new deployment gets a new id and a new /exec URL; to ship new code at an existing URL use script_update_deployment instead. Web app access settings come from the manifest (appsscript.json "webapp").',
      inputSchema: {
        account: accountEnum.describe('Google account alias'),
        scriptId: scriptIdSchema,
        versionNumber: z.number().int().min(1).describe('Version from script_create_version'),
        description: z.string().optional().describe('Deployment note'),
        manifestFileName: z.string().default('appsscript').describe('Manifest file name, normally "appsscript"'),
      },
    },
    async ({ account, scriptId, versionNumber, description, manifestFileName }) => {
      try {
        const auth = await getClient(account as Account);
        const script = google.script({ version: 'v1', auth });
        const res = await script.projects.deployments.create({
          scriptId,
          requestBody: { versionNumber, description, manifestFileName },
        });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(res.data, null, 2) }],
        };
      } catch (error: any) {
        return handleAppsScriptError(error, account as Account);
      }
    },
  );

  server.registerTool(
    'script_update_deployment',
    {
      description: 'Point an existing Apps Script deployment at a different version (the editor\'s Deploy > Manage deployments > edit > New version). Keeps the deployment id and its /exec URL, so live forms and webhooks pick up the new code.',
      inputSchema: {
        account: accountEnum.describe('Google account alias'),
        scriptId: scriptIdSchema,
        deploymentId: z.string().describe('Deployment id from script_list_deployments (starts with "AKfycb")'),
        versionNumber: z.number().int().min(1).describe('Version to serve, from script_create_version'),
        description: z.string().optional().describe('Deployment note'),
        manifestFileName: z.string().default('appsscript').describe('Manifest file name, normally "appsscript"'),
      },
    },
    async ({ account, scriptId, deploymentId, versionNumber, description, manifestFileName }) => {
      try {
        const auth = await getClient(account as Account);
        const script = google.script({ version: 'v1', auth });
        const res = await script.projects.deployments.update({
          scriptId,
          deploymentId,
          requestBody: { deploymentConfig: { scriptId, versionNumber, description, manifestFileName } },
        });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(res.data, null, 2) }],
        };
      } catch (error: any) {
        return handleAppsScriptError(error, account as Account);
      }
    },
  );
}

function handleAppsScriptError(error: any, account: Account) {
  return handleGoogleApiError(error, account, 'Apps Script tools need: the optional "ops" scope bundle on this account (GOOGLE_OPTIONAL_SCOPES=ops, then re-consent it with BUNDLES=ops ONLY=<alias> node scripts/mint-prod-tokens.mjs); the Apps Script API enabled in the OAuth client\'s Cloud project; the "Google Apps Script API" toggle ON for this user at https://script.google.com/home/usersettings; and edit access to the script.');
}
