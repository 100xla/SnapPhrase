/**
 * SnapPhrase v1.7.3 — Cloud & Folder Two-Way Sync Engine
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const PROVIDER_CACHE_TTL_MS = 60 * 1000;
let _cachedProviders = null;
let _cachedProvidersAt = 0;

/**
 * Detects locally synced cloud folders (OneDrive, Google Drive, Dropbox, iCloud, Nextcloud, ownCloud)
 * with an in-memory TTL cache so frequent UI syncs never hammer the filesystem.
 */
function detectCloudProviders({ forceRefresh = false } = {}) {
  if (
    process.env.SNAPPHRASE_MOCK_CLOUD_PROVIDERS &&
    process.env.SNAPPHRASE_MOCK_CLOUD_PROVIDERS.trim()
  ) {
    try {
      const mocked = JSON.parse(process.env.SNAPPHRASE_MOCK_CLOUD_PROVIDERS);
      if (Array.isArray(mocked)) return mocked;
    } catch (e) {}
  }

  const now = Date.now();
  if (!forceRefresh && _cachedProviders && now - _cachedProvidersAt < PROVIDER_CACHE_TTL_MS) {
    return _cachedProviders;
  }

  const home = os.homedir();
  const candidates = [];
  const seenRoots = new Set();

  const addProvider = (id, name, rootDir) => {
    if (!rootDir || typeof rootDir !== 'string') return;
    const cleanRoot = path.resolve(rootDir.trim());
    const normKey = cleanRoot.toLowerCase();
    if (seenRoots.has(normKey)) return;
    try {
      if (fs.existsSync(cleanRoot) && fs.statSync(cleanRoot).isDirectory()) {
        seenRoots.add(normKey);
        candidates.push({
          id,
          name,
          rootPath: cleanRoot,
          targetFolder: path.join(cleanRoot, 'SnapPhrase'),
        });
      }
    } catch (e) {}
  };

  // 1. OneDrive
  const oneDrivePaths = [
    process.env.OneDriveConsumer,
    process.env.OneDrive,
    process.env.OneDriveCommercial,
    path.join(home, 'OneDrive'),
  ];
  for (const p of oneDrivePaths) {
    if (p) {
      addProvider('onedrive', 'OneDrive', p);
      break;
    }
  }

  // 2. Google Drive
  const gDrivePaths = [
    path.join(home, 'Google Drive'),
    path.join(home, 'My Drive'),
    path.join(home, 'Meine Ablage'),
    'G:\\My Drive',
    'G:\\Meine Ablage',
  ];
  for (const p of gDrivePaths) {
    if (fs.existsSync(p)) {
      addProvider('gdrive', 'Google Drive', p);
      break;
    }
  }

  // 3. Dropbox (via info.json or default folder)
  let dropboxAdded = false;
  const dropboxInfos = [
    process.env.APPDATA ? path.join(process.env.APPDATA, 'Dropbox', 'info.json') : '',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Dropbox', 'info.json') : '',
  ].filter(Boolean);
  for (const infoPath of dropboxInfos) {
    try {
      if (fs.existsSync(infoPath)) {
        const parsed = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
        const dbPath =
          (parsed.personal && parsed.personal.path) ||
          (parsed.business && parsed.business.path) ||
          '';
        if (dbPath && fs.existsSync(dbPath)) {
          addProvider('dropbox', 'Dropbox', dbPath);
          dropboxAdded = true;
          break;
        }
      }
    } catch (e) {}
  }
  if (!dropboxAdded) {
    addProvider('dropbox', 'Dropbox', path.join(home, 'Dropbox'));
  }

  // 4. iCloud Drive
  addProvider('icloud', 'iCloud Drive', path.join(home, 'iCloudDrive'));

  // 5. Nextcloud & ownCloud
  addProvider('nextcloud', 'Nextcloud', path.join(home, 'Nextcloud'));
  addProvider('owncloud', 'ownCloud', path.join(home, 'ownCloud'));

  _cachedProviders = candidates;
  _cachedProvidersAt = now;
  return candidates;
}

function isSelfStorageFolder(localFilePath, targetFolder) {
  if (!targetFolder || !localFilePath) return false;
  try {
    const a = path.resolve(String(targetFolder).trim()).toLowerCase();
    const b = path.resolve(path.dirname(localFilePath)).toLowerCase();
    return a === b;
  } catch (e) {
    return false;
  }
}

function inspectSyncFolder(localFilePath, targetFolder, hashFn) {
  const cleanFolder = String(targetFolder || '').trim();
  if (!cleanFolder) return { valid: false, reason: 'empty' };
  if (isSelfStorageFolder(localFilePath, cleanFolder)) {
    return { valid: false, reason: 'self-folder' };
  }

  const remoteFile = path.join(cleanFolder, 'bausteine.ini');
  try {
    if (!fs.existsSync(remoteFile)) {
      return { valid: true, hasExistingRemoteFile: false, differsFromLocal: false };
    }
    const remoteRaw = fs.readFileSync(remoteFile, 'utf8');
    if (!remoteRaw || remoteRaw.trim().length < 5) {
      return { valid: true, hasExistingRemoteFile: false, differsFromLocal: false };
    }
    const remoteHash = hashFn(remoteRaw);
    const localRaw = fs.existsSync(localFilePath) ? fs.readFileSync(localFilePath, 'utf8') : '';
    const localHash = localRaw ? hashFn(localRaw) : '';
    const stat = fs.statSync(remoteFile);
    return {
      valid: true,
      hasExistingRemoteFile: true,
      differsFromLocal: remoteHash !== localHash,
      remoteModifiedAt: stat.mtime ? stat.mtime.toISOString() : '',
    };
  } catch (err) {
    return { valid: false, reason: 'unreachable', error: err.message };
  }
}

function buildConflictCopyName() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `bausteine.conflict-${stamp}.ini`;
}

function saveRemoteConflictCopySync(folderPath, remoteRaw) {
  try {
    let name = buildConflictCopyName();
    let target = path.join(folderPath, name);
    if (fs.existsSync(target)) {
      const base = name.replace(/\.ini$/, '');
      const ms = String(new Date().getMilliseconds()).padStart(3, '0');
      name = `${base}_${ms}.ini`;
      target = path.join(folderPath, name);
      let idx = 2;
      while (fs.existsSync(target)) {
        name = `${base}_${ms}_${idx}.ini`;
        target = path.join(folderPath, name);
        idx++;
      }
    }
    fs.writeFileSync(target, remoteRaw, 'utf8');
    return name;
  } catch (err) {
    console.error('[Sync] Failed to save sync conflict copy:', err);
    return '';
  }
}

async function pathExistsAsync(targetPath) {
  try {
    await fs.promises.access(targetPath, fs.constants.F_OK);
    return true;
  } catch (e) {
    return false;
  }
}

async function saveRemoteConflictCopyAsync(folderPath, remoteRaw) {
  try {
    let name = buildConflictCopyName();
    let target = path.join(folderPath, name);
    if (await pathExistsAsync(target)) {
      const base = name.replace(/\.ini$/, '');
      const ms = String(new Date().getMilliseconds()).padStart(3, '0');
      name = `${base}_${ms}.ini`;
      target = path.join(folderPath, name);
      let idx = 2;
      while (await pathExistsAsync(target)) {
        name = `${base}_${ms}_${idx}.ini`;
        target = path.join(folderPath, name);
        idx++;
      }
    }
    await fs.promises.writeFile(target, remoteRaw, 'utf8');
    return name;
  } catch (err) {
    console.error('[Sync] Failed to save async sync conflict copy:', err);
    return '';
  }
}

function mirrorFileSync(folderPath, fileContent) {
  if (!fs.existsSync(folderPath)) {
    fs.mkdirSync(folderPath, { recursive: true });
  }
  const syncFilePath = path.join(folderPath, 'bausteine.ini');
  const tmpSyncPath = `${syncFilePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmpSyncPath, fileContent, 'utf8');
    try {
      fs.renameSync(tmpSyncPath, syncFilePath);
    } catch (renameErr) {
      fs.writeFileSync(syncFilePath, fileContent, 'utf8');
      try {
        if (fs.existsSync(tmpSyncPath)) fs.unlinkSync(tmpSyncPath);
      } catch (e) {}
    }
  } finally {
    try {
      if (fs.existsSync(tmpSyncPath)) fs.unlinkSync(tmpSyncPath);
    } catch (e) {}
  }
}

async function mirrorFileAsync(folderPath, fileContent) {
  await fs.promises.mkdir(folderPath, { recursive: true });
  const syncFilePath = path.join(folderPath, 'bausteine.ini');
  const tmpSyncPath = `${syncFilePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.promises.writeFile(tmpSyncPath, fileContent, 'utf8');
    try {
      await fs.promises.rename(tmpSyncPath, syncFilePath);
    } catch (renameErr) {
      await fs.promises.writeFile(syncFilePath, fileContent, 'utf8');
      try {
        await fs.promises.unlink(tmpSyncPath);
      } catch (e) {}
    }
  } finally {
    try {
      await fs.promises.unlink(tmpSyncPath);
    } catch (e) {}
  }
}

function resolveTwoWayDecision({
  forceMode,
  lastSyncedHash,
  localHash,
  remoteHash,
  remoteMtimeMs,
  localMtimeMs,
}) {
  if (forceMode === 'pull') {
    return { decision: 'pull', isThreeWayConflict: false };
  }
  if (forceMode === 'push') {
    return { decision: 'push', isThreeWayConflict: false };
  }
  if (lastSyncedHash) {
    if (localHash === lastSyncedHash) {
      return { decision: 'pull', isThreeWayConflict: false };
    }
    if (remoteHash === lastSyncedHash) {
      return { decision: 'push', isThreeWayConflict: false };
    }
  }
  const isThreeWayConflict = Boolean(
    lastSyncedHash && localHash !== lastSyncedHash && remoteHash !== lastSyncedHash
  );
  const decision = remoteMtimeMs > localMtimeMs + 250 ? 'pull' : 'push';
  return { decision, isThreeWayConflict };
}

function syncTwoWaySync(storage, options = {}) {
  const folderPath = storage.localSyncConfig.folderPath;
  if (!folderPath || storage.inMemoryOnly) {
    return { status: 'idle', action: 'none', changed: false };
  }

  storage.flushSave();

  const syncFilePath = path.join(folderPath, 'bausteine.ini');
  const forceMode = options.force === 'pull' ? 'pull' : options.force === 'push' ? 'push' : '';

  try {
    const localExists = fs.existsSync(storage.filePath);
    const localRaw = localExists ? fs.readFileSync(storage.filePath, 'utf8') : '';
    const localHash = localRaw ? storage._hashContent(localRaw) : '';

    if (!fs.existsSync(syncFilePath)) {
      if (!localRaw) {
        return { status: 'ok', action: 'none', changed: false };
      }
      const ok = storage._mirrorToSyncFolderSync(localRaw);
      return {
        status: ok ? 'ok' : 'offline',
        action: ok ? 'pushed' : 'offline',
        changed: false,
      };
    }

    const remoteRaw = fs.readFileSync(syncFilePath, 'utf8');
    if (!remoteRaw || remoteRaw.trim().length < 5) {
      return { status: 'ok', action: 'ignored-transient', changed: false };
    }
    const remoteHash = storage._hashContent(remoteRaw);

    if (remoteHash === localHash) {
      storage.localSyncConfig.lastSyncedHash = remoteHash;
      if (!storage.localSyncConfig.lastSyncedAt) {
        storage.localSyncConfig.lastSyncedAt = new Date().toISOString();
      }
      storage.localSyncConfig.lastSyncStatus = 'ok';
      storage.localSyncConfig.lastSyncError = '';
      storage._writePersistedUiPrefs();
      return { status: 'ok', action: 'in-sync', changed: false };
    }

    const remoteStat = fs.statSync(syncFilePath);
    const localStat = localExists ? fs.statSync(storage.filePath) : { mtimeMs: 0 };
    const { decision, isThreeWayConflict } = resolveTwoWayDecision({
      forceMode,
      lastSyncedHash: storage.localSyncConfig.lastSyncedHash,
      localHash,
      remoteHash,
      remoteMtimeMs: remoteStat.mtimeMs,
      localMtimeMs: localStat.mtimeMs,
    });

    if (decision === 'pull') {
      storage._applyPulledRawContent(remoteRaw);
      storage.localSyncConfig.lastSyncedHash = remoteHash;
      storage.localSyncConfig.lastSyncedAt = new Date().toISOString();
      storage.localSyncConfig.lastSyncStatus = 'ok';
      storage.localSyncConfig.lastSyncError = '';
      storage._writePersistedUiPrefs();
      return { status: 'ok', action: 'pulled', changed: true };
    }

    let conflictBackupName = '';
    if (isThreeWayConflict) {
      conflictBackupName = saveRemoteConflictCopySync(folderPath, remoteRaw);
    }

    const pushedOk = storage._mirrorToSyncFolderSync(localRaw);
    return {
      status: pushedOk ? 'ok' : 'offline',
      action: pushedOk ? 'pushed' : 'offline',
      changed: false,
      conflictBackupName,
    };
  } catch (err) {
    storage.localSyncConfig.lastSyncStatus = 'offline';
    storage.localSyncConfig.lastSyncError = err.message;
    return { status: 'offline', action: 'error', changed: false, error: err.message };
  }
}

async function syncTwoWayAsync(storage, options = {}) {
  const folderPath = storage.localSyncConfig.folderPath;
  if (!folderPath || storage.inMemoryOnly) {
    return { status: 'idle', action: 'none', changed: false };
  }

  storage.flushSave();

  const syncFilePath = path.join(folderPath, 'bausteine.ini');
  const forceMode = options.force === 'pull' ? 'pull' : options.force === 'push' ? 'push' : '';

  try {
    const localExists = await pathExistsAsync(storage.filePath);
    const localRaw = localExists ? await fs.promises.readFile(storage.filePath, 'utf8') : '';
    const localHash = localRaw ? storage._hashContent(localRaw) : '';

    if (!(await pathExistsAsync(syncFilePath))) {
      if (!localRaw) {
        return { status: 'ok', action: 'none', changed: false };
      }
      const ok = await storage._mirrorToSyncFolderAsync(localRaw);
      return {
        status: ok ? 'ok' : 'offline',
        action: ok ? 'pushed' : 'offline',
        changed: false,
      };
    }

    const remoteRaw = await fs.promises.readFile(syncFilePath, 'utf8');
    if (!remoteRaw || remoteRaw.trim().length < 5) {
      return { status: 'ok', action: 'ignored-transient', changed: false };
    }
    const remoteHash = storage._hashContent(remoteRaw);

    if (remoteHash === localHash) {
      storage.localSyncConfig.lastSyncedHash = remoteHash;
      if (!storage.localSyncConfig.lastSyncedAt) {
        storage.localSyncConfig.lastSyncedAt = new Date().toISOString();
      }
      storage.localSyncConfig.lastSyncStatus = 'ok';
      storage.localSyncConfig.lastSyncError = '';
      storage._writePersistedUiPrefs();
      return { status: 'ok', action: 'in-sync', changed: false };
    }

    const remoteStat = await fs.promises.stat(syncFilePath);
    const localStat = localExists ? await fs.promises.stat(storage.filePath) : { mtimeMs: 0 };
    const { decision, isThreeWayConflict } = resolveTwoWayDecision({
      forceMode,
      lastSyncedHash: storage.localSyncConfig.lastSyncedHash,
      localHash,
      remoteHash,
      remoteMtimeMs: remoteStat.mtimeMs,
      localMtimeMs: localStat.mtimeMs,
    });

    if (decision === 'pull') {
      storage._applyPulledRawContent(remoteRaw);
      storage.localSyncConfig.lastSyncedHash = remoteHash;
      storage.localSyncConfig.lastSyncedAt = new Date().toISOString();
      storage.localSyncConfig.lastSyncStatus = 'ok';
      storage.localSyncConfig.lastSyncError = '';
      storage._writePersistedUiPrefs();
      return { status: 'ok', action: 'pulled', changed: true };
    }

    let conflictBackupName = '';
    if (isThreeWayConflict) {
      conflictBackupName = await saveRemoteConflictCopyAsync(folderPath, remoteRaw);
    }

    const pushedOk = await storage._mirrorToSyncFolderAsync(localRaw);
    return {
      status: pushedOk ? 'ok' : 'offline',
      action: pushedOk ? 'pushed' : 'offline',
      changed: false,
      conflictBackupName,
    };
  } catch (err) {
    storage.localSyncConfig.lastSyncStatus = 'offline';
    storage.localSyncConfig.lastSyncError = err.message;
    return { status: 'offline', action: 'error', changed: false, error: err.message };
  }
}

module.exports = {
  detectCloudProviders,
  isSelfStorageFolder,
  inspectSyncFolder,
  saveRemoteConflictCopySync,
  saveRemoteConflictCopyAsync,
  mirrorFileSync,
  mirrorFileAsync,
  resolveTwoWayDecision,
  syncTwoWaySync,
  syncTwoWayAsync,
};
