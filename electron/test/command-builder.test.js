const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { buildLaunch, validateTaskInput } = require('../command-builder');


const runtimeSettings = {
  userId: '42',
  cookie: 'secret-cookie',
  proxy: '127.0.0.1:1080',
  storePath: 'D:\\images',
  pythonCommand: 'python',
  metadataDb: 'D:\\app-data\\pixiv-metadata.sqlite3',
};
const repoRoot = path.resolve(__dirname, '..', '..');

test('builds bookmark launch and keeps cookie out of arguments', () => {
  const launch = buildLaunch({
    id: 'bookmark-1',
    type: 'bookmark',
    params: { maxImages: 20, capacityMb: 200 },
  }, runtimeSettings, repoRoot);

  assert.equal(launch.command, 'python');
  assert.deepEqual(launch.args.slice(2), [
    'bookmark',
    '--user-id', '42',
    '--store-path', 'D:\\images',
    '--capacity-mb', '200',
    '--metadata-db', runtimeSettings.metadataDb,
    '--proxy', '127.0.0.1:1080',
    '--max-images', '20',
  ]);
  assert.equal(launch.args.includes('secret-cookie'), false);
  assert.equal(launch.env.PIXIV_COOKIE, 'secret-cookie');
  assert.equal(launch.env.PYTHONUTF8, '1');
  assert.equal(launch.args.includes(runtimeSettings.metadataDb), true);
});

test('builds artist launch with artist id', () => {
  const launch = buildLaunch({
    id: 'artist-1',
    type: 'artist',
    params: { artistId: '32548944', capacityMb: 100 },
  }, runtimeSettings, repoRoot);

  assert.deepEqual(launch.args.slice(-2), ['--artist-id', '32548944']);
});

test('builds tag filter launch without cookie', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pixiv-filter-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sourceDir = path.join(root, 'images');
  fs.mkdirSync(sourceDir);
  fs.writeFileSync(path.join(sourceDir, 'tags.json'), '{}');

  const launch = buildLaunch({
    id: 'filter-1',
    type: 'filter-tag',
    params: {
      tag: 'cat',
      sourceDir,
      outputDir: path.join(root, 'selected'),
      partial: true,
      dryRun: true,
    },
  }, runtimeSettings, repoRoot);

  assert.equal(Object.hasOwn(launch.env, 'PIXIV_COOKIE'), false);
  assert.equal(launch.args.includes('--partial'), true);
  assert.equal(launch.args.includes('--dry-run'), true);
  assert.equal(launch.args.includes(runtimeSettings.metadataDb), true);
});

test('builds local tag collection launch with crawler credentials', (t) => {
  const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixiv-collect-'));
  t.after(() => fs.rmSync(sourceDir, { recursive: true, force: true }));

  const launch = buildLaunch({
    id: 'collect-1',
    type: 'collect-tags',
    params: { sourceDir },
  }, runtimeSettings, repoRoot);

  assert.deepEqual(launch.args.slice(2), [
    'collect-tags',
    '--source-dir', sourceDir,
    '--user-id', '42',
    '--metadata-db', runtimeSettings.metadataDb,
    '--proxy', '127.0.0.1:1080',
  ]);
  assert.equal(launch.args.includes('secret-cookie'), false);
  assert.equal(launch.env.PIXIV_COOKIE, 'secret-cookie');
});

test('rejects missing crawler settings and invalid numbers', () => {
  assert.throws(
    () => validateTaskInput({
      type: 'bookmark',
      params: { maxImages: 0, capacityMb: 100 },
    }, { ...runtimeSettings, cookie: '' }),
    /Cookie is required/,
  );
  assert.throws(
    () => validateTaskInput({
      type: 'bookmark',
      params: { maxImages: 0, capacityMb: 100 },
    }, runtimeSettings),
    /maximum image count must be a positive integer/i,
  );
});

test('rejects tag filter source without tags index or metadata database', (t) => {
  const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixiv-filter-'));
  t.after(() => fs.rmSync(sourceDir, { recursive: true, force: true }));

  assert.throws(
    () => validateTaskInput({
      type: 'filter-tag',
      params: {
        tag: 'cat',
        sourceDir,
        outputDir: path.join(sourceDir, 'selected'),
      },
    }, runtimeSettings),
    /TAG metadata does not exist/,
  );
});

test('rejects tag collection source that is not a directory', () => {
  assert.throws(
    () => validateTaskInput({
      type: 'collect-tags',
      params: { sourceDir: 'Z:\\missing-pixiv-images' },
    }, runtimeSettings),
    /source directory does not exist/i,
  );
});
