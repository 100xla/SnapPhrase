'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { preparePastePayloads } = require('../src/markdown');

test('preparePastePayloads calculates Rich-Text cursorOffset accurately across Markdown lists', () => {
  const input = 'Intro:\n- Vorher\n- Hier {cursor}tippen\n- Nachher 1\n- Nachher 2';
  const res = preparePastePayloads(input, { richText: true });
  const expectedTail = 'tippen\nNachher 1\nNachher 2';
  assert.equal(res.cursorOffset, expectedTail.length);
  assert.ok(res.html.includes('<ul'));
  assert.ok(!res.text.includes('{cursor}'));
  assert.ok(!res.html.includes('{cursor}'));
});

test('preparePastePayloads strips duplicate {cursor} markers in plain and rich modes', () => {
  const plain = preparePastePayloads('Start {cursor}Mitte {cursor}Ende', { richText: false });
  assert.equal(plain.text, 'Start Mitte Ende');
  assert.equal(plain.cursorOffset, 'Mitte Ende'.length);

  const rich = preparePastePayloads('Start **{cursor}Mitte** {cursor}Ende', { richText: true });
  assert.equal(rich.text, 'Start Mitte Ende');
  assert.equal(rich.cursorOffset, 'Mitte Ende'.length);
  assert.ok(!rich.html.includes('{cursor}'));
});

test('preparePastePayloads prevents template/cursor injection from user prompt inputs', () => {
  const rawTemplate = 'Hallo {?Notiz},\nErgebnis:\n{cursor}Ok';
  const res = preparePastePayloads(rawTemplate, {
    richText: false,
    variableReplacements: [{ occurrences: ['{?Notiz}'], value: '{datum} {cursor} {n}' }],
  });
  assert.equal(res.text, 'Hallo {datum} {cursor} {n},\nErgebnis:\nOk');
  assert.equal(res.cursorOffset, 2); // Only "Ok" after the template's {cursor}
});
