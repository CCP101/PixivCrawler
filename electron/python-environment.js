const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');


const CONDA_ENV_NAME = 'pixiv_py311';

function pythonInPrefix(prefix, platform, pathApi) {
  return platform === 'win32'
    ? pathApi.join(prefix, 'python.exe')
    : pathApi.join(prefix, 'bin', 'python');
}

function condaRootFromPrefix(prefix, envName, pathApi) {
  if (!prefix) {
    return '';
  }
  if (pathApi.basename(prefix).toLowerCase() === envName.toLowerCase()) {
    return pathApi.dirname(pathApi.dirname(prefix));
  }
  if (pathApi.basename(pathApi.dirname(prefix)).toLowerCase() === 'envs') {
    return pathApi.dirname(pathApi.dirname(prefix));
  }
  return prefix;
}

function addCondaRoot(roots, candidate, pathApi) {
  if (!candidate) {
    return;
  }
  const name = pathApi.basename(candidate).toLowerCase();
  if (name === 'scripts' || name === 'condabin') {
    roots.add(pathApi.dirname(candidate));
    return;
  }
  if (name === 'bin'
      && pathApi.basename(pathApi.dirname(candidate)).toLowerCase()
        === 'library') {
    roots.add(pathApi.dirname(pathApi.dirname(candidate)));
    return;
  }
  if (name.includes('conda')) {
    roots.add(candidate);
  }
}

function queryCondaPython(
  envName,
  platform,
  spawnSyncImpl = spawnSync,
) {
  const result = spawnSyncImpl(
    'conda',
    [
      'run',
      '-n', envName,
      'python',
      '-c', 'import sys; print(sys.executable)',
    ],
    {
      encoding: 'utf8',
      env: process.env,
      shell: platform === 'win32',
      timeout: 15000,
      windowsHide: true,
    },
  );
  if (result.error || result.status !== 0) {
    return '';
  }
  return String(result.stdout ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1) || '';
}

function findCondaPython({
  envName = CONDA_ENV_NAME,
  platform = process.platform,
  environment = process.env,
  existsSync = fs.existsSync,
  query = (name) => queryCondaPython(name, platform),
} = {}) {
  const pathApi = platform === 'win32' ? path.win32 : path.posix;
  const candidates = [];
  const roots = new Set();
  const activePrefix = String(environment.CONDA_PREFIX ?? '').trim();

  if (activePrefix
      && pathApi.basename(activePrefix).toLowerCase()
        === envName.toLowerCase()) {
    candidates.push(pythonInPrefix(activePrefix, platform, pathApi));
  }
  if (activePrefix) {
    roots.add(condaRootFromPrefix(activePrefix, envName, pathApi));
  }

  const condaExe = String(environment.CONDA_EXE ?? '').trim();
  if (condaExe) {
    addCondaRoot(roots, pathApi.dirname(condaExe), pathApi);
  }

  const pathValue = String(environment.PATH ?? environment.Path ?? '');
  for (const entry of pathValue.split(pathApi.delimiter)) {
    addCondaRoot(roots, entry.trim(), pathApi);
  }

  const userProfile = String(
    environment.USERPROFILE ?? environment.HOME ?? '',
  ).trim();
  if (userProfile) {
    for (const directory of ['anaconda3', 'miniconda3']) {
      roots.add(pathApi.join(userProfile, directory));
    }
  }

  for (const root of roots) {
    candidates.push(pythonInPrefix(
      pathApi.join(root, 'envs', envName),
      platform,
      pathApi,
    ));
  }
  for (const candidate of new Set(candidates)) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  const queried = query(envName);
  return queried && existsSync(queried) ? queried : '';
}

function resolvePythonCommand(options = {}) {
  return findCondaPython(options) || options.fallback || 'python';
}

module.exports = {
  CONDA_ENV_NAME,
  findCondaPython,
  queryCondaPython,
  resolvePythonCommand,
};
