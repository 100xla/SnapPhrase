'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const AES256 = require('../src/crypto');
const Storage = require('../src/storage');

test('listRollingBackups caches decrypted PBKDF2 metadata between repeated calls', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snapphrase-bakcache-'));
  const origDecrypt = AES256.decrypt;
  let decryptCalls = 0;

  try {
    const iniPath = path.join(tempDir, 'bausteine.ini');
    const storage = new Storage(iniPath, { systemLocale: 'de-DE' });
    storage.init();
    storage.encryptDatabase('CachePass!123');
    storage.saveSnippet({
      title: 'Cache Test 1',
      kuerzel: 'ct1',
      category: 'Test',
      content: 'Inhalt 1',
    });
    storage.createRollingBackup();

    AES256.decrypt = (...args) => {
      decryptCalls++;
      return origDecrypt.apply(AES256, args);
    };

    const first = storage.listRollingBackups();
    assert.ok(first.length >= 1);
    assert.ok(decryptCalls >= 1, 'First uncached call should decrypt rolling backup(s)');
    const callsAfterFirst = decryptCalls;

    const second = storage.listRollingBackups();
    assert.equal(second.length, first.length);
    assert.equal(second[0].snippetCount, first[0].snippetCount);
    assert.equal(decryptCalls, callsAfterFirst, 'Second call must hit cache with 0 PBKDF2 decryptions');
  } finally {
    AES256.decrypt = origDecrypt;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Serialized async push queue & two-way async sync handle offline 3-way conflict copies safely', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snapphrase-synctest-'));
  try {
    const pc1Dir = path.join(tempDir, 'pc1');
    const pc2Dir = path.join(tempDir, 'pc2');
    const cloudDir = path.join(tempDir, 'CloudVault');
    fs.mkdirSync(pc1Dir, { recursive: true });
    fs.mkdirSync(pc2Dir, { recursive: true });

    const pc1 = new Storage(path.join(pc1Dir, 'bausteine.ini'), { systemLocale: 'de-DE' });
    pc1.init();
    pc1.saveSnippet({ title: 'Basis', kuerzel: 'bas', category: 'Sync', content: 'Initial' });

    const cfg1 = pc1.configureSyncFolder(cloudDir, { providerId: 'custom', mode: 'push' });
    assert.equal(cfg1.success, true);

    // Rapid back-to-back async pushes must end with the latest state in cloudDir
    await Promise.all([
      pc1._mirrorToSyncFolderAsync('[A]\r\nInhalt=First\r\n\r\n'),
      pc1._mirrorToSyncFolderAsync('[B]\r\nInhalt=SecondLatest\r\n\r\n'),
    ]);
    const latestRemote = fs.readFileSync(path.join(cloudDir, 'bausteine.ini'), 'utf8');
    assert.ok(latestRemote.includes('SecondLatest'), 'Serialized async queue must land final payload last');

    // Re-sync cleanly from PC 1 local state to PC 2
    pc1.save();
    pc1.flushSave();
    const pc2 = new Storage(path.join(pc2Dir, 'bausteine.ini'), { systemLocale: 'de-DE' });
    pc2.init();
    const cfg2 = pc2.configureSyncFolder(cloudDir, { providerId: 'custom', mode: 'pull' });
    assert.equal(cfg2.action, 'pulled');

    // Simulate both PCs editing offline independently, with PC 1 having newer local mtime -> 3-way conflict copy!
    pc2.saveSnippet({ title: 'PC2-Offline', kuerzel: 'p2', category: 'Sync', content: 'Remote offline edit' });
    pc2.flushSave();

    // Ensure PC 1 local save happens slightly after PC 2 remote write so PC 1 wins mtime comparison
    await new Promise((r) => setTimeout(r, 320));
    // Suppress push during offline edit to simulate offline NAS/Cloud state on PC 1
    const prevFolder = pc1.localSyncConfig.folderPath;
    pc1._suppressSyncPush = true;
    try {
      pc1.saveSnippet({ title: 'PC1-Offline', kuerzel: 'p1', category: 'Sync', content: 'Local offline edit' });
      pc1.save();
    } finally {
      pc1._suppressSyncPush = false;
    }
    assert.equal(pc1.localSyncConfig.folderPath, prevFolder);

    const conflictRes = await pc1.syncNowAsync();
    assert.equal(conflictRes.status, 'ok');
    assert.equal(conflictRes.action, 'pushed');
    assert.ok(
      conflictRes.conflictBackupName && conflictRes.conflictBackupName.startsWith('bausteine.conflict-'),
      `Expected conflict backup copy before overwriting independently edited remote file, got ${conflictRes.conflictBackupName}`
    );
    const conflictPath = path.join(cloudDir, conflictRes.conflictBackupName);
    assert.ok(fs.existsSync(conflictPath), 'Conflict backup file must exist in sync folder');
    assert.ok(
      fs.readFileSync(conflictPath, 'utf8').includes('PC2-Offline'),
      'Conflict backup must preserve remote PC2 offline edits'
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
