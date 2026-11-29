'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  applyDateOffsets,
  applyVariableReplacements,
  formatDateTimeCustom,
  resolveTemplates,
} = require('../src/templates');

test('applyDateOffsets clamps month-end and leap-day overflows properly', () => {
  const jan31_2026 = new Date(2026, 0, 31, 10, 0, 0);
  const feb2026 = applyDateOffsets(jan31_2026, ['+1m']);
  assert.equal(feb2026.getFullYear(), 2026);
  assert.equal(feb2026.getMonth(), 1);
  assert.equal(feb2026.getDate(), 28);

  const jan31_2024 = new Date(2024, 0, 31, 10, 0, 0);
  const febLeap = applyDateOffsets(jan31_2024, ['+1m']);
  assert.equal(febLeap.getMonth(), 1);
  assert.equal(febLeap.getDate(), 29);

  const mar31_2026 = new Date(2026, 2, 31, 10, 0, 0);
  const febBack = applyDateOffsets(mar31_2026, ['-1m']);
  assert.equal(febBack.getMonth(), 1);
  assert.equal(febBack.getDate(), 28);

  const feb29_2024 = new Date(2024, 1, 29, 10, 0, 0);
  const nextYear = applyDateOffsets(feb29_2024, ['+1y']);
  assert.equal(nextYear.getFullYear(), 2025);
  assert.equal(nextYear.getMonth(), 1);
  assert.equal(nextYear.getDate(), 28);
});

test('formatDateTimeCustom supports MMMM, MMM, dddd, ddd, M, D in DE and EN', () => {
  // Sunday 2026-11-29 (Nov 29)
  const d = new Date(2026, 10, 29, 9, 5, 0);
  assert.equal(formatDateTimeCustom(d, 'dddd, D. MMMM YYYY', 'de'), 'Sonntag, 29. November 2026');
  assert.equal(formatDateTimeCustom(d, 'ddd MMM M', 'de'), 'So Nov 11');
  assert.equal(formatDateTimeCustom(d, 'dddd, MMMM D, YYYY', 'en'), 'Sunday, November 29, 2026');
  assert.equal(formatDateTimeCustom(d, 'ddd MMM', 'en'), 'Sun Nov');
});

test('resolveTemplates resolves localized dates, offsets, {clipboard}, and {n}', () => {
  const fixedNow = new Date(2026, 0, 31, 14, 7, 9);
  const res = resolveTemplates(
    'Termin: {datum:+1m} ({date:+1m:MMMM YYYY}){n}Inhalt: {clipboard}',
    'ClipboardWert',
    { now: fixedNow, effectiveLanguage: 'en' }
  );
  assert.equal(res, 'Termin: 28.02.2026 (February 2026)\nInhalt: ClipboardWert');
});

test('applyVariableReplacements replaces prompt occurrences literally', () => {
  const out = applyVariableReplacements('Hallo {?Name}, heute {?Name}!', [
    { occurrences: ['{?Name}'], value: 'Max {datum}' },
  ]);
  assert.equal(out, 'Hallo Max {datum}, heute Max {datum}!');
});
