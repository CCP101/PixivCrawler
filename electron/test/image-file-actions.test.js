const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const {
  handleImageFileAction,
  normalizeFileActionInput,
} = require('../image-file-actions');


function createDependencies(overrides = {}) {
  const calls = [];
  const resolvedPath = path.resolve('D:\\images\\sample.png');
  return {
    calls,
    resolvedPath,
    dependencies: {
      fileSystem: {
        realpath: async (filePath) => {
          calls.push(['realpath', filePath]);
          return resolvedPath;
        },
        stat: async (filePath) => {
          calls.push(['stat', filePath]);
          return { isFile: () => true };
        },
      },
      shell: {
        openPath: async (filePath) => {
          calls.push(['open', filePath]);
          return '';
        },
        showItemInFolder: (filePath) => calls.push(['reveal', filePath]),
        trashItem: async (filePath) => calls.push(['trash', filePath]),
      },
      clipboard: {
        writeText: (filePath) => calls.push(['copy', filePath]),
      },
      dialog: {
        showMessageBox: async (...args) => {
          calls.push(['confirm', ...args]);
          return { response: 1 };
        },
      },
      ...overrides,
    },
  };
}

test('validates image file action input', () => {
  assert.deepEqual(normalizeFileActionInput({
    action: 'copy-path',
    path: ' D:\\images\\sample.png ',
  }), {
    action: 'copy-path',
    filePath: 'D:\\images\\sample.png',
  });
  assert.throws(
    () => normalizeFileActionInput({ action: 'delete', path: 'sample.png' }),
    /Unsupported image file action/,
  );
  assert.throws(
    () => normalizeFileActionInput({ action: 'open', path: '' }),
    /Image file path is required/,
  );
});

test('opens, reveals, and copies a validated image path', async () => {
  for (const [action, expectedCall] of [
    ['open', 'open'],
    ['reveal', 'reveal'],
    ['copy-path', 'copy'],
  ]) {
    const { calls, dependencies, resolvedPath } = createDependencies();
    const result = await handleImageFileAction({
      action,
      path: 'D:\\images\\sample.png',
    }, dependencies);

    assert.equal(result.canceled, false);
    assert.deepEqual(calls.at(-1), [expectedCall, resolvedPath]);
  }
});

test('does not trash an image when confirmation is canceled', async () => {
  const { calls, dependencies } = createDependencies({
    dialog: {
      showMessageBox: async (...args) => {
        calls.push(['confirm', ...args]);
        return { response: 0 };
      },
    },
  });

  const result = await handleImageFileAction({
    action: 'trash',
    path: 'D:\\images\\sample.png',
  }, dependencies);

  assert.equal(result.canceled, true);
  assert.equal(calls.some(([name]) => name === 'trash'), false);
});

test('trashes an image after confirmation', async () => {
  const parentWindow = { isDestroyed: () => false };
  const { calls, dependencies, resolvedPath } = createDependencies({
    parentWindow,
  });

  const result = await handleImageFileAction({
    action: 'trash',
    path: 'D:\\images\\sample.png',
  }, dependencies);

  const confirmCall = calls.find(([name]) => name === 'confirm');
  assert.equal(confirmCall[1], parentWindow);
  assert.equal(confirmCall[2].buttons[1], '移到回收站');
  assert.deepEqual(calls.at(-1), ['trash', resolvedPath]);
  assert.equal(result.canceled, false);
});

test('reports failures from the default image application', async () => {
  const { dependencies } = createDependencies({
    shell: {
      openPath: async () => 'No application is registered',
    },
  });

  await assert.rejects(
    handleImageFileAction({
      action: 'open',
      path: 'D:\\images\\sample.png',
    }, dependencies),
    /No application is registered/,
  );
});
