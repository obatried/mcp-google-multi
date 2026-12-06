import { describe, it, expect } from 'vitest';
import { escapeLeadingSign } from '../src/tools/sheets.js';

describe('escapeLeadingSign (USER_ENTERED write guard)', () => {
  it('keeps a "+" phone with trailing text as text instead of a #ERROR! formula', () => {
    expect(escapeLeadingSign([['+18327734374 · nti@gmail.com']])).toEqual([["'+18327734374 · nti@gmail.com"]]);
  });

  it('keeps the "+" on a bare phone number instead of storing a number', () => {
    expect(escapeLeadingSign([['+15550001111']])).toEqual([["'+15550001111"]]);
  });

  it('escapes "-" text but leaves negative numbers alone', () => {
    expect(escapeLeadingSign([['- bullet note', '-5', '-3.25']])).toEqual([["'- bullet note", '-5', '-3.25']]);
  });

  it('leaves formulas, plain text, dates and non-strings untouched', () => {
    const row = ['=SUM(A1:A3)', 'Nti Ababio', '2026-10-25', 42, true, null];
    expect(escapeLeadingSign([row])).toEqual([row]);
  });
});
