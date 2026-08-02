const fs = require('node:fs');
const path = require('node:path');


const DEFAULTS = Object.freeze({
  userId: '',
  proxy: '',
  storePath: 'images',
  pythonCommand: 'python',
  metadataDb: '',
});

function normalizeSettings(settings, defaults = DEFAULTS) {
  const storedPythonCommand = String(settings.pythonCommand ?? '').trim();
  const shouldMigratePython = defaults.pythonCommand !== DEFAULTS.pythonCommand
    && ['python', 'py'].includes(storedPythonCommand.toLowerCase());
  return {
    userId: String(settings.userId ?? '').trim(),
    proxy: String(settings.proxy ?? '').trim(),
    storePath: String(settings.storePath ?? defaults.storePath).trim(),
    pythonCommand: shouldMigratePython
      ? defaults.pythonCommand
      : storedPythonCommand || defaults.pythonCommand,
    metadataDb: String(
      settings.metadataDb ?? defaults.metadataDb,
    ).trim(),
  };
}

function createSettingsStore({
  filePath,
  crypto,
  defaultMetadataDb,
  defaultPythonCommand,
}) {
  const defaults = {
    ...DEFAULTS,
    pythonCommand: String(
      defaultPythonCommand ?? DEFAULTS.pythonCommand,
    ).trim() || DEFAULTS.pythonCommand,
    metadataDb: String(
      defaultMetadataDb
      ?? path.join(path.dirname(filePath), 'pixiv-metadata.sqlite3'),
    ),
  };
  function readStored() {
    if (!fs.existsSync(filePath)) {
      return {};
    }
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  }

  function writeStored(settings) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(settings, null, 2), 'utf8');
  }

  function load() {
    const stored = readStored();
    return {
      ...DEFAULTS,
      ...defaults,
      ...normalizeSettings(stored, defaults),
      hasCookie: Boolean(stored.encryptedCookie),
    };
  }

  function save(settings) {
    const stored = readStored();
    const next = {
      ...normalizeSettings(settings, defaults),
    };
    const cookie = String(settings.cookie ?? '');

    if (cookie) {
      if (!crypto.isEncryptionAvailable()) {
        throw new Error('Operating system encryption is unavailable');
      }
      next.encryptedCookie = crypto.encryptString(cookie).toString('base64');
    } else if (stored.encryptedCookie) {
      next.encryptedCookie = stored.encryptedCookie;
    }

    writeStored(next);
    return load();
  }

  function getRuntimeSettings() {
    const stored = readStored();
    const settings = {
      ...DEFAULTS,
      ...defaults,
      ...normalizeSettings(stored, defaults),
      cookie: '',
    };
    if (stored.encryptedCookie) {
      if (!crypto.isEncryptionAvailable()) {
        throw new Error('Operating system encryption is unavailable');
      }
      settings.cookie = crypto.decryptString(
        Buffer.from(stored.encryptedCookie, 'base64'),
      );
    }
    return settings;
  }

  return {
    getRuntimeSettings,
    load,
    save,
  };
}

module.exports = {
  createSettingsStore,
};
