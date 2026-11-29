'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const AES256 = require('../src/crypto');

test('AES256 sync encrypt + decrypt round-trip preserves UTF-8 text', () => {
  const secret = 'Geheimer Satzbaustein äöüß € 🔐';
  const cipher = AES256.encrypt(secret, 'MasterPass!42');
  assert.ok(cipher.length > 80);
  const plain = AES256.decrypt(cipher, 'MasterPass!42', 2);
  assert.equal(plain, secret);
});

test('AES256 async encryptAsync + decrypt round-trip works off main thread', async () => {
  const secret = 'Asynchroner Tresor Inhalt\nZeile 2 — 🚀';
  const cipher = await AES256.encryptAsync(secret, 'AsyncKey#2026');
  const plain = AES256.decrypt(cipher, 'AsyncKey#2026', 2);
  assert.equal(plain, secret);
});

test('AES256 decrypt rejects wrong password and tampered HMAC', () => {
  const cipher = AES256.encrypt('TopSecret', 'RightPassword');
  assert.throws(() => AES256.decrypt(cipher, 'WrongPassword', 2), /HMAC|Passwort/i);

  const rawBuf = Buffer.from(cipher, 'base64');
  rawBuf[rawBuf.length - 1] ^= 0xff;
  const tampered = rawBuf.toString('base64');
  assert.throws(() => AES256.decrypt(tampered, 'RightPassword', 2), /HMAC/i);
});
