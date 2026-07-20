const path = require('node:path');


function resolveDirectoryDialogDefaultPath(currentPath, fallbackPath) {
  const fallback = String(fallbackPath ?? '').trim();
  const requested = String(currentPath ?? '').trim();
  if (!requested || !path.isAbsolute(requested)) {
    return fallback;
  }
  const resolved = path.resolve(requested);
  const parent = path.dirname(resolved);
  return parent || resolved;
}

function buildDirectoryDialogOptions(currentPath, fallbackPath,
                                     platform = process.platform) {
  const properties = ['openDirectory'];
  if (platform === 'win32') {
    properties.push('dontAddToRecent');
  }
  return {
    title: '选择目录',
    defaultPath: resolveDirectoryDialogDefaultPath(
      currentPath,
      fallbackPath,
    ),
    properties,
  };
}

module.exports = {
  buildDirectoryDialogOptions,
  resolveDirectoryDialogDefaultPath,
};
