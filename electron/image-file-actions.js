const fs = require('node:fs/promises');
const path = require('node:path');


const SUPPORTED_ACTIONS = new Set([
  'open',
  'reveal',
  'copy-path',
  'trash',
]);


function normalizeFileActionInput(input) {
  const action = String(input?.action ?? '').trim();
  const filePath = String(input?.path ?? '').trim();
  if (!SUPPORTED_ACTIONS.has(action)) {
    throw new Error('Unsupported image file action');
  }
  if (!filePath) {
    throw new Error('Image file path is required');
  }
  return { action, filePath };
}

async function resolveImageFile(filePath, fileSystem = fs) {
  const requestedPath = path.resolve(filePath);
  try {
    const resolvedPath = await fileSystem.realpath(requestedPath);
    const stat = await fileSystem.stat(resolvedPath);
    if (!stat.isFile()) {
      throw new Error('not a file');
    }
    return resolvedPath;
  } catch (error) {
    throw new Error(`Image file is unavailable: ${requestedPath}`, {
      cause: error,
    });
  }
}

async function showTrashConfirmation(filePath, dialogApi, parentWindow) {
  const options = {
    type: 'warning',
    title: '确认删除图片',
    message: `确定要将“${path.basename(filePath)}”移到回收站吗？`,
    detail: filePath,
    buttons: ['取消', '移到回收站'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
  const canAttachToWindow = parentWindow
    && (typeof parentWindow.isDestroyed !== 'function'
      || !parentWindow.isDestroyed());
  return canAttachToWindow
    ? dialogApi.showMessageBox(parentWindow, options)
    : dialogApi.showMessageBox(options);
}

async function handleImageFileAction(input, dependencies) {
  const { action, filePath: requestedPath } = normalizeFileActionInput(input);
  const filePath = await resolveImageFile(
    requestedPath,
    dependencies.fileSystem,
  );

  if (action === 'open') {
    const errorMessage = await dependencies.shell.openPath(filePath);
    if (errorMessage) {
      throw new Error(`Unable to open image: ${errorMessage}`);
    }
  } else if (action === 'reveal') {
    dependencies.shell.showItemInFolder(filePath);
  } else if (action === 'copy-path') {
    dependencies.clipboard.writeText(filePath);
  } else {
    const confirmation = await showTrashConfirmation(
      filePath,
      dependencies.dialog,
      dependencies.parentWindow,
    );
    if (confirmation.response !== 1) {
      return {
        action,
        path: requestedPath,
        resolvedPath: filePath,
        canceled: true,
      };
    }
    await dependencies.shell.trashItem(filePath);
  }

  return {
    action,
    path: requestedPath,
    resolvedPath: filePath,
    canceled: false,
  };
}

module.exports = {
  handleImageFileAction,
  normalizeFileActionInput,
  resolveImageFile,
  showTrashConfirmation,
};
