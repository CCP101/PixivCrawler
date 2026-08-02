const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  calculateTagStats,
  loadTagImages,
  loadTagStats,
} = require('../tag-stats');


test('counts image pages and each tag once per artwork', () => {
  const result = calculateTagStats({
    100: ['cat', 'blue', 'cat'],
    101: ['cat', 'red'],
    102: [],
  }, new Map([['100', 2], ['101', 1]]));
  assert.equal(result.totalArtworks, 3);
  assert.equal(result.totalImages, 3);
  assert.equal(result.totalTags, 3);
  assert.deepEqual(result.stats, [
    { tag: 'cat', count: 3, artworkCount: 2 },
    { tag: 'blue', count: 2, artworkCount: 1 },
    { tag: 'red', count: 1, artworkCount: 1 },
  ]);
});

test('supports wrapped maps, record arrays, and tag objects', () => {
  assert.deepEqual(calculateTagStats({ artworks: {
    1: { tags: [{ tag: '猫' }, { name: 'cat' }] },
    2: { tagList: ['猫'] },
  } }, new Map([['1', 2], ['2', 1]])).stats, [
    { tag: '猫', count: 3, artworkCount: 2 },
    { tag: 'cat', count: 2, artworkCount: 1 },
  ]);
  assert.deepEqual(calculateTagStats([
    { id: '1', tags: ['landscape'] },
    { id: '2', tags: ['landscape', 'sky'] },
  ], new Map([['1', 1], ['2', 1]])).stats, [
    { tag: 'landscape', count: 2, artworkCount: 2 },
    { tag: 'sky', count: 1, artworkCount: 1 },
  ]);
});

test('loads only tags.json from the selected directory', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tag-stats-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(directory, 'tags.json'), JSON.stringify({
    1: ['cat'],
    2: ['cat', 'dog'],
    3: ['missing'],
  }));
  fs.writeFileSync(path.join(directory, '1_p0.jpg'), '');
  fs.writeFileSync(path.join(directory, '1_p1.png'), '');
  fs.writeFileSync(path.join(directory, '2_p0.webp'), '');
  fs.writeFileSync(path.join(directory, '2_note.txt'), '');
  const result = await loadTagStats(directory);
  assert.equal(result.sourcePath, path.join(directory, 'tags.json'));
  assert.equal(result.totalImages, 3);
  assert.deepEqual(result.stats, [
    { tag: 'cat', count: 3, artworkCount: 2 },
    { tag: 'dog', count: 1, artworkCount: 1 },
    { tag: 'missing', count: 0, artworkCount: 1 },
  ]);
});

test('reports missing and invalid tags.json', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tag-stats-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  await assert.rejects(loadTagStats(directory), /tags\.json does not exist/);
  fs.writeFileSync(path.join(directory, 'tags.json'), '{bad json');
  await assert.rejects(loadTagStats(directory), /invalid JSON/);
});

test('loads every local image for an exact TAG match', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tag-images-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(directory, 'tags.json'), JSON.stringify({
    10: ['猫', 'cat'],
    2: ['猫'],
    30: ['猫耳'],
  }));
  for (const name of [
    '10_p1.png',
    '2_p0.jpg',
    '10_p0.webp',
    '30_p0.png',
    '10_note.txt',
  ]) {
    fs.writeFileSync(path.join(directory, name), '');
  }

  const result = await loadTagImages(directory, '猫');

  assert.equal(result.sourceDirectory, directory);
  assert.equal(result.tag, '猫');
  assert.equal(result.artworkCount, 2);
  assert.equal(result.imageCount, 3);
  assert.deepEqual(result.images.map((image) => image.name), [
    '2_p0.jpg',
    '10_p0.webp',
    '10_p1.png',
  ]);
  assert.equal(result.images.every((image) => image.previewUrl.startsWith('file:')), true);
});

test('keeps TAG statistics after images move without tags.json', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tag-metadata-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'source');
  const destination = path.join(root, 'destination');
  const metadataDb = path.join(root, 'pixiv-metadata.sqlite3');
  fs.mkdirSync(source);
  fs.mkdirSync(destination);
  fs.writeFileSync(path.join(source, 'tags.json'), JSON.stringify({
    100: ['cat'],
  }));
  fs.writeFileSync(path.join(source, '100_p0.jpg'), '');

  const imported = await loadTagStats(source, metadataDb);
  assert.equal(imported.totalImages, 1);
  assert.deepEqual(imported.stats, [
    { tag: 'cat', count: 1, artworkCount: 1 },
  ]);

  fs.renameSync(
    path.join(source, '100_p0.jpg'),
    path.join(destination, '100_p0.jpg'),
  );
  const moved = await loadTagStats(destination, metadataDb);
  assert.equal(moved.sourcePath, metadataDb);
  assert.deepEqual(moved.stats, [
    { tag: 'cat', count: 1, artworkCount: 1 },
  ]);

  const gallery = await loadTagImages(destination, 'cat', metadataDb);
  assert.deepEqual(gallery.images.map((image) => image.name), ['100_p0.jpg']);
});

test('rejects an empty TAG gallery request', async () => {
  await assert.rejects(loadTagImages('D:\\images', '  '), /TAG is required/);
});

test('rejects unsupported top-level values', () => {
  assert.throws(() => calculateTagStats('not a map'), /object or array/);
});
