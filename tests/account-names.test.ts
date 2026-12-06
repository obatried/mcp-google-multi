import { describe, it, expect } from 'vitest';
import { parseAccountNames } from '../src/accounts.js';

describe('parseAccountNames', () => {
  it('maps alias to display name', () => {
    expect(parseAccountNames('kumba:Obafemi Ajayi, ume:Ume Habiba')).toEqual({ kumba: 'Obafemi Ajayi', ume: 'Ume Habiba' });
  });

  it('is empty when unset and skips bad entries', () => {
    expect(parseAccountNames(undefined)).toEqual({});
    expect(parseAccountNames('nocolon, :NoAlias, x:')).toEqual({});
  });
});
