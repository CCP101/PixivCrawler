const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  buildDirectoryDialogOptions,
  resolveDirectoryDialogDefaultPath,
} = require('../directory-dialog');


test('opens beside the current directory instead of enumerating its files', () => {
  const parent = path.join(os.tmpdir(), 'picture-library');
  const current = path.join(parent, 'large-image-folder');

  assert.equal(resolveDirectoryDialogDefaultPath(current, 'fallback'), parent);
});

test('uses the fallback for empty and relative directory fields', () => {
  const fallback = path.join(os.homedir(), 'Pictures');

  assert.equal(resolveDirectoryDialogDefaultPath('', fallback), fallback);
  assert.equal(
    resolveDirectoryDialogDefaultPath('relative-images', fallback),
    fallback,
  );
});

test('builds Windows directory picker options without recent-item tracking', () => {
  const fallback = path.join(os.homedir(), 'Pictures');
  const current = path.join(os.tmpdir(), 'large-image-folder');

  assert.deepEqual(
    buildDirectoryDialogOptions(current, fallback, 'win32'),
    {
      title: '选择目录',
      defaultPath: path.dirname(current),
      properties: ['openDirectory', 'dontAddToRecent'],
    },
  );
  assert.deepEqual(
    buildDirectoryDialogOptions('', fallback, 'linux').properties,
    ['openDirectory'],
  );
});
