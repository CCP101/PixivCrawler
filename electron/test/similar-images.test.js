const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const test = require('node:test');

const {
  decorateSimilarImagesResult,
  handleProgressLine,
  normalizeScanInput,
  scanSimilarImages,
} = require('../similar-images');


test('normalizes similar image scan input', () => {
  assert.deepEqual(normalizeScanInput({
    sourceDir: ' D:\\images ',
    threshold: '5',
    recursive: true,
  }), {
    sourceDir: 'D:\\images',
    threshold: 5,
    recursive: true,
  });
  assert.throws(
    () => normalizeScanInput({ sourceDir: 'D:\\images', threshold: 65 }),
    /threshold/i,
  );
});

test('decorates image paths with file preview urls', () => {
  const imagePath = path.join(os.tmpdir(), 'sample image.png');
  const result = decorateSimilarImagesResult({
    groups: [{ images: [{ path: imagePath }] }],
  });
  assert.equal(
    result.groups[0].images[0].previewUrl,
    pathToFileURL(imagePath).href,
  );
});

test('parses progress lines from python stderr', () => {
  const events = [];
  assert.equal(handleProgressLine(
    '[SIMILAR_IMAGES_PROGRESS] {"phase":"hashing","current":1,"total":2}',
    (event) => events.push(event),
  ), true);
  assert.equal(handleProgressLine('ordinary stderr', () => {}), false);
  assert.deepEqual(events, [{
    phase: 'hashing',
    current: 1,
    total: 2,
  }]);
});

test('runs similar image scanner through python cli', async (t) => {
  const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'similar-images-'));
  t.after(() => fs.rmSync(sourceDir, { recursive: true, force: true }));
  const repoRoot = path.resolve(__dirname, '..', '..');
  let launch;
  const events = [];

  const result = await scanSimilarImages({
    sourceDir,
    threshold: 4,
    recursive: true,
  }, {
    pythonCommand: 'python',
  }, repoRoot, {
    onProgress: (event) => events.push(event),
    runner: async (command, args, options, onProgress) => {
      launch = { command, args, options };
      onProgress({ phase: 'hashing', current: 1, total: 2 });
      return {
        groups: [{
          images: [{ path: path.join(sourceDir, 'a.png') }],
        }],
      };
    },
  });

  assert.equal(launch.command, 'python');
  assert.deepEqual(launch.args.slice(2, 9), [
    'similar-images',
    '--source-dir',
    fs.realpathSync(sourceDir),
    '--threshold',
    '4',
    '--recursive',
  ]);
  assert.equal(launch.options.cwd, repoRoot);
  assert.equal(result.groups[0].images[0].previewUrl.startsWith('file:'), true);
  assert.deepEqual(events, [
    { phase: 'hashing', current: 1, total: 2 },
    { phase: 'completed', current: 1, total: 1, label: '扫描完成' },
  ]);
});
