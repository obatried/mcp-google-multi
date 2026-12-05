import { describe, it, expect } from 'vitest';
import { flattenReport, toPropertyName } from '../src/tools/analytics.js';

describe('toPropertyName', () => {
  it('prefixes a bare numeric id', () => {
    expect(toPropertyName('510902626')).toBe('properties/510902626');
  });
  it('keeps an already-prefixed name', () => {
    expect(toPropertyName(' properties/510902626 ')).toBe('properties/510902626');
  });
});

describe('flattenReport', () => {
  it('keys row values by header name and keeps totals', () => {
    const out = flattenReport({
      dimensionHeaders: [{ name: 'pagePath' }, { name: 'date' }],
      metricHeaders: [{ name: 'sessions', type: 'TYPE_INTEGER' }],
      rows: [
        { dimensionValues: [{ value: '/milo' }, { value: '20261112' }], metricValues: [{ value: '42' }] },
        { dimensionValues: [{ value: '/' }, { value: '20261112' }], metricValues: [{ value: '7' }] },
      ],
      totals: [{ dimensionValues: [{ value: 'RESERVED_TOTAL' }, { value: 'RESERVED_TOTAL' }], metricValues: [{ value: '49' }] }],
      rowCount: 2,
    });
    expect(out.rowCount).toBe(2);
    expect(out.rows).toEqual([
      { pagePath: '/milo', date: '20261112', sessions: '42' },
      { pagePath: '/', date: '20261112', sessions: '7' },
    ]);
    expect(out.totals?.[0].sessions).toBe('49');
    expect(out.metricTypes).toEqual({ sessions: 'TYPE_INTEGER' });
  });

  it('handles an empty report', () => {
    const out = flattenReport({ metricHeaders: [{ name: 'activeUsers' }] });
    expect(out.rowCount).toBe(0);
    expect(out.rows).toEqual([]);
    expect(out.totals).toBeUndefined();
  });
});
