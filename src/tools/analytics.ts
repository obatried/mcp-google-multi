import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { google } from 'googleapis';
import type { analyticsdata_v1beta } from 'googleapis';
import { ACCOUNTS } from '../accounts.js';
import type { Account } from '../accounts.js';
import { getClient } from '../client.js';
import { handleGoogleApiError } from './_errors.js';

const accountEnum = z.enum(ACCOUNTS);

const propertySchema = z
  .string()
  .describe('GA4 property id, numeric ("510902626") or "properties/510902626". Get it from analytics_account_summaries.');

const filterSchema = z
  .record(z.string(), z.any())
  .optional()
  .describe('GA4 FilterExpression JSON, e.g. {"filter":{"fieldName":"pagePath","stringFilter":{"matchType":"BEGINS_WITH","value":"/milo"}}}');

const orderBysSchema = z
  .array(z.record(z.string(), z.any()))
  .optional()
  .describe('GA4 OrderBy list, e.g. [{"metric":{"metricName":"sessions"},"desc":true}]');

export function toPropertyName(property: string): string {
  const trimmed = property.trim();
  return trimmed.startsWith('properties/') ? trimmed : `properties/${trimmed}`;
}

/** Turns GA4's header + positional value arrays into one object per row keyed by dimension/metric name. */
export function flattenReport(data: analyticsdata_v1beta.Schema$RunReportResponse) {
  const dims = (data.dimensionHeaders ?? []).map(h => h.name ?? '');
  const mets = (data.metricHeaders ?? []).map(h => h.name ?? '');
  const toObjects = (rows: analyticsdata_v1beta.Schema$Row[] | undefined) =>
    (rows ?? []).map(row => {
      const out: Record<string, string | null> = {};
      dims.forEach((d, i) => { out[d] = row.dimensionValues?.[i]?.value ?? null; });
      mets.forEach((m, i) => { out[m] = row.metricValues?.[i]?.value ?? null; });
      return out;
    });
  return {
    rowCount: data.rowCount ?? 0,
    rows: toObjects(data.rows ?? undefined),
    ...(data.totals?.length ? { totals: toObjects(data.totals) } : {}),
    metricTypes: Object.fromEntries((data.metricHeaders ?? []).map(h => [h.name, h.type])),
    ...(data.metadata ? { metadata: data.metadata } : {}),
  };
}

export function registerAnalyticsTools(server: McpServer): void {
  // ─── Admin ───────────────────────────────────────────────

  server.registerTool(
    'analytics_account_summaries',
    {
      description: 'List every GA4 account and the properties under it that this Google account can see. Use first to find a property id.',
      inputSchema: {
        account: accountEnum.describe('Google account alias'),
        pageToken: z.string().optional().describe('nextPageToken from a previous call'),
      },
    },
    async ({ account, pageToken }) => {
      try {
        const auth = await getClient(account as Account);
        const admin = google.analyticsadmin({ version: 'v1beta', auth });
        const res = await admin.accountSummaries.list({ pageSize: 200, pageToken });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(res.data, null, 2) }],
        };
      } catch (error: any) {
        return handleAnalyticsError(error, account as Account);
      }
    },
  );

  // ─── Data ────────────────────────────────────────────────

  server.registerTool(
    'analytics_run_report',
    {
      description: 'Run a GA4 report (the Explorer/Reports screens) for a property: dimensions x metrics over date ranges, with optional filters and sort. Rows come back as objects keyed by field name.',
      inputSchema: {
        account: accountEnum.describe('Google account alias'),
        property: propertySchema,
        metrics: z.array(z.string()).min(1).describe('Metric API names, e.g. ["sessions","activeUsers","eventCount","conversions"]'),
        dimensions: z.array(z.string()).optional().describe('Dimension API names, e.g. ["date","pagePath","sessionSourceMedium","eventName","deviceCategory"]'),
        startDate: z.string().default('28daysAgo').describe('YYYY-MM-DD, "today", "yesterday" or "NdaysAgo"'),
        endDate: z.string().default('today').describe('YYYY-MM-DD, "today", "yesterday" or "NdaysAgo"'),
        compareStartDate: z.string().optional().describe('Optional second date range start, for period comparison'),
        compareEndDate: z.string().optional().describe('Optional second date range end'),
        dimensionFilter: filterSchema,
        metricFilter: filterSchema,
        orderBys: orderBysSchema,
        limit: z.number().int().min(1).max(250000).default(1000).describe('Max rows'),
        offset: z.number().int().min(0).optional().describe('Row offset for paging'),
      },
    },
    async ({ account, property, metrics, dimensions, startDate, endDate, compareStartDate, compareEndDate, dimensionFilter, metricFilter, orderBys, limit, offset }) => {
      try {
        const auth = await getClient(account as Account);
        const data = google.analyticsdata({ version: 'v1beta', auth });
        const dateRanges = [{ startDate, endDate }];
        if (compareStartDate && compareEndDate) dateRanges.push({ startDate: compareStartDate, endDate: compareEndDate });
        const res = await data.properties.runReport({
          property: toPropertyName(property),
          requestBody: {
            metrics: metrics.map(name => ({ name })),
            dimensions: dimensions?.map(name => ({ name })),
            dateRanges,
            dimensionFilter,
            metricFilter,
            orderBys,
            limit: String(limit),
            offset: offset !== undefined ? String(offset) : undefined,
            metricAggregations: ['TOTAL'],
          },
        });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(flattenReport(res.data), null, 2) }],
        };
      } catch (error: any) {
        return handleAnalyticsError(error, account as Account);
      }
    },
  );

  server.registerTool(
    'analytics_run_realtime_report',
    {
      description: 'GA4 realtime report (last 30 minutes; up to 60 on GA4 360) for a property, like the Realtime overview screen.',
      inputSchema: {
        account: accountEnum.describe('Google account alias'),
        property: propertySchema,
        metrics: z.array(z.string()).min(1).default(['activeUsers']).describe('Realtime metric names, e.g. ["activeUsers","eventCount","screenPageViews"]'),
        dimensions: z.array(z.string()).optional().describe('Realtime dimension names, e.g. ["unifiedScreenName","country","deviceCategory","eventName","minutesAgo"]'),
        dimensionFilter: filterSchema,
        orderBys: orderBysSchema,
        limit: z.number().int().min(1).max(100000).default(100).describe('Max rows'),
      },
    },
    async ({ account, property, metrics, dimensions, dimensionFilter, orderBys, limit }) => {
      try {
        const auth = await getClient(account as Account);
        const data = google.analyticsdata({ version: 'v1beta', auth });
        const res = await data.properties.runRealtimeReport({
          property: toPropertyName(property),
          requestBody: {
            metrics: metrics.map(name => ({ name })),
            dimensions: dimensions?.map(name => ({ name })),
            dimensionFilter,
            orderBys,
            limit: String(limit),
            metricAggregations: ['TOTAL'],
          },
        });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(flattenReport(res.data), null, 2) }],
        };
      } catch (error: any) {
        return handleAnalyticsError(error, account as Account);
      }
    },
  );
}

function handleAnalyticsError(error: any, account: Account) {
  return handleGoogleApiError(error, account, 'GA4 tools need the optional "ops" scope bundle on this account (GOOGLE_OPTIONAL_SCOPES=ops, then re-consent it with BUNDLES=ops ONLY=<alias> node scripts/mint-prod-tokens.mjs), the Analytics Data + Admin APIs enabled in the OAuth client\'s Cloud project, and the account must have access to the property.');
}
