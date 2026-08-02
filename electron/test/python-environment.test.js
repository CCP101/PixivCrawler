const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const {
  findCondaPython,
  resolvePythonCommand,
} = require('../python-environment');


const root = 'D:\\RuntimeEnvironment\\anaconda3';
const target = path.win32.join(root, 'envs', 'pixiv_py311', 'python.exe');

test('finds pixiv_py311 beside the active Conda base environment', () => {
  const command = findCondaPython({
    platform: 'win32',
    environment: {
      CONDA_PREFIX: root,
      PATH: '',
    },
    existsSync: (candidate) => candidate === target,
    query: () => '',
  });

  assert.equal(command, target);
});

test('finds pixiv_py311 from Conda entries on PATH', () => {
  const command = findCondaPython({
    platform: 'win32',
    environment: {
      PATH: path.win32.join(root, 'condabin'),
    },
    existsSync: (candidate) => candidate === target,
    query: () => '',
  });

  assert.equal(command, target);
});

test('uses conda query when no installation root can be inferred', () => {
  const command = findCondaPython({
    platform: 'win32',
    environment: {},
    existsSync: (candidate) => candidate === target,
    query: () => target,
  });

  assert.equal(command, target);
});

test('falls back to system Python when pixiv_py311 is unavailable', () => {
  const command = resolvePythonCommand({
    platform: 'win32',
    environment: {},
    existsSync: () => false,
    query: () => '',
  });

  assert.equal(command, 'python');
});
