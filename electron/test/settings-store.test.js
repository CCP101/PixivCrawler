const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { createSettingsStore } = require('../settings-store');


function createFakeCrypto() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(`encrypted:${value}`, 'utf8'),
    decryptString: (value) => value.toString('utf8').replace('encrypted:', ''),
  };
}

function createFixture(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pixiv-settings-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const filePath = path.join(root, 'settings.json');
  return {
    filePath,
    store: createSettingsStore({
      filePath,
      crypto: createFakeCrypto(),
      ...options,
    }),
  };
}

test('stores encrypted cookie without plaintext', (t) => {
  const { filePath, store } = createFixture(t);

  store.save({
    userId: '42',
    cookie: 'secret-cookie',
    proxy: '127.0.0.1:1080',
    storePath: 'D:\\images',
    pythonCommand: 'python',
  });

  const saved = fs.readFileSync(filePath, 'utf8');
  assert.equal(saved.includes('secret-cookie'), false);
  assert.equal(store.load().hasCookie, true);
  assert.equal(Object.hasOwn(store.load(), 'cookie'), false);
  assert.equal(store.getRuntimeSettings().cookie, 'secret-cookie');
});

test('preserves encrypted cookie when save receives an empty cookie', (t) => {
  const { store } = createFixture(t);
  store.save({
    userId: '42',
    cookie: 'first-cookie',
    proxy: '',
    storePath: 'images',
    pythonCommand: 'python',
  });

  store.save({
    userId: '43',
    cookie: '',
    proxy: '',
    storePath: 'new-images',
    pythonCommand: 'py',
  });

  assert.equal(store.getRuntimeSettings().cookie, 'first-cookie');
  assert.equal(store.load().userId, '43');
});

test('uses defaults when no settings file exists', (t) => {
  const { filePath, store } = createFixture(t);

  assert.deepEqual(store.load(), {
    userId: '',
    proxy: '',
    storePath: 'images',
    pythonCommand: 'python',
    metadataDb: path.join(path.dirname(filePath), 'pixiv-metadata.sqlite3'),
    hasCookie: false,
  });
});

test('migrates the legacy PATH Python setting to detected Conda', (t) => {
  const condaPython = 'D:\\conda\\envs\\pixiv_py311\\python.exe';
  const { filePath, store } = createFixture(t, {
    defaultPythonCommand: condaPython,
  });
  fs.writeFileSync(filePath, JSON.stringify({
    pythonCommand: 'python',
  }));

  assert.equal(store.load().pythonCommand, condaPython);
  assert.equal(store.getRuntimeSettings().pythonCommand, condaPython);
});

test('uses detected Conda Python for new settings', (t) => {
  const condaPython = 'D:\\conda\\envs\\pixiv_py311\\python.exe';
  const { store } = createFixture(t, {
    defaultPythonCommand: condaPython,
  });

  assert.equal(store.load().pythonCommand, condaPython);
});

test('preserves a custom Python executable path', (t) => {
  const condaPython = 'D:\\conda\\envs\\pixiv_py311\\python.exe';
  const customPython = 'E:\\portable-python\\python.exe';
  const { filePath, store } = createFixture(t, {
    defaultPythonCommand: condaPython,
  });
  fs.writeFileSync(filePath, JSON.stringify({
    pythonCommand: customPython,
  }));

  assert.equal(store.load().pythonCommand, customPython);
});

test('refuses to save a cookie when encryption is unavailable', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pixiv-settings-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createSettingsStore({
    filePath: path.join(root, 'settings.json'),
    crypto: {
      isEncryptionAvailable: () => false,
    },
  });

  assert.throws(
    () => store.save({
      userId: '42',
      cookie: 'secret',
      proxy: '',
      storePath: 'images',
      pythonCommand: 'python',
    }),
    /encryption is unavailable/i,
  );
});
