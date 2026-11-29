'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { compareSemver, parseSha256Sums, computeFileSha256 } = require('../src/updater');

test('compareSemver orders versions accurately', () => {
  assert.equal(compareSemver('1.7.3', '1.7.2'), 1);
  assert.equal(compareSemver('v1.7.2', '1.7.2'), 0);
  assert.equal(compareSemver('1.7.2', '1.8.0'), -1);
});

test('parseSha256Sums & computeFileSha256 verify release binary integrity', async () => {
  const sums = parseSha256Sums(
    [
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  SnapPhrase-Setup-1.7.3.exe',
      'a'.repeat(64) + ' *SnapPhrase-Portable-1.7.3.exe',
    ].join('\n')
  );
  assert.equal(
    sums.get('snapphrase-setup-1.7.3.exe'),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
  );
  assert.equal(sums.get('snapphrase-portable-1.7.3.exe'), 'a'.repeat(64));

  const tmpFile = path.join(os.tmpdir(), `snapphrase-sha-test-${Date.now()}.bin`);
  try {
    const payload = Buffer.from('SnapPhrase binary payload');
    fs.writeFileSync(tmpFile, payload);
    const expected = crypto.createHash('sha256').update(payload).digest('hex');
    const actual = await computeFileSha256(tmpFile);
    assert.equal(actual, expected);
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch (_) {}
  }
});
