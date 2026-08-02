const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  safeStorage,
  shell,
} = require('electron');

const { buildLaunch, validateTaskInput } = require('./command-builder');
const { buildDirectoryDialogOptions } = require('./directory-dialog');
const { handleImageFileAction } = require('./image-file-actions');
const { resolvePythonCommand } = require('./python-environment');
const { createSettingsStore } = require('./settings-store');
const { scanSimilarImages } = require('./similar-images');
const { createTaskManager } = require('./task-manager');
const { loadTagImages, loadTagStats } = require('./tag-stats');


const repoRoot = path.resolve(__dirname, '..');
let mainWindow;
let settingsStore;
let taskManager;
let allowQuit = false;
const tagGalleryWindows = new Set();

function sendTasks(tasks) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('tasks:changed', tasks);
  }
}

function startPythonProcess(task) {
  const launch = buildLaunch(
    task,
    settingsStore.getRuntimeSettings(),
    repoRoot,
  );
  return spawn(launch.command, launch.args, {
    cwd: launch.cwd,
    env: launch.env,
    windowsHide: true,
  });
}

function stopProcessTree(child) {
  if (!child?.pid) {
    return Promise.resolve();
  }
  if (process.platform !== 'win32') {
    child.kill('SIGTERM');
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const killer = spawn(
      'taskkill',
      ['/pid', String(child.pid), '/t', '/f'],
      { windowsHide: true },
    );
    killer.once('error', reject);
    killer.once('close', (code) => {
      if (code === 0 || code === 128) {
        resolve();
      } else {
        reject(new Error(`taskkill exited with code ${code}`));
      }
    });
  });
}

function validateSettingsInput(settings) {
  if (!String(settings.userId ?? '').trim()) {
    throw new Error('Pixiv user ID is required');
  }
  if (!String(settings.storePath ?? '').trim()) {
    throw new Error('Image storage directory is required');
  }
  if (!String(settings.pythonCommand ?? '').trim()) {
    throw new Error('Python command is required');
  }
  if (!String(settings.metadataDb ?? '').trim()) {
    throw new Error('TAG metadata database is required');
  }
  if (!String(settings.cookie ?? '').trim() && !settingsStore.load().hasCookie) {
    throw new Error('Pixiv Cookie is required');
  }
}

function registerIpcHandlers() {
  ipcMain.handle('settings:load', () => settingsStore.load());
  ipcMain.handle('settings:save', (_event, settings) => {
    validateSettingsInput(settings);
    return settingsStore.save(settings);
  });
  ipcMain.handle('dialog:select-directory', async (_event, currentPath) => {
    const result = await dialog.showOpenDialog(
      mainWindow,
      buildDirectoryDialogOptions(
        currentPath,
        app.getPath('pictures'),
      ),
    );
    return result.canceled ? null : result.filePaths[0];
  });
  ipcMain.handle('tasks:list', () => taskManager.snapshot());
  ipcMain.handle('tasks:create', (_event, input) => {
    validateTaskInput(input, settingsStore.getRuntimeSettings());
    return taskManager.createTask(input);
  });
  ipcMain.handle('tasks:cancel', (_event, taskId) => (
    taskManager.cancelTask(taskId)
  ));
  ipcMain.handle('tasks:stop', (_event, taskId) => (
    taskManager.stopTask(taskId)
  ));
  ipcMain.handle('tasks:remove', (_event, taskId) => (
    taskManager.removeTask(taskId)
  ));
  ipcMain.handle('tags:stats', (_event, sourceDirectory) => (
    loadTagStats(
      sourceDirectory,
      settingsStore.getRuntimeSettings().metadataDb,
    )
  ));
  ipcMain.handle('tags:open-gallery', async (event, input) => {
    const gallery = await loadTagImages(
      input?.sourceDirectory,
      input?.tag,
      settingsStore.getRuntimeSettings().metadataDb,
    );
    const parentWindow = BrowserWindow.fromWebContents(event.sender);
    const galleryWindow = new BrowserWindow({
      width: 1180,
      height: 820,
      minWidth: 760,
      minHeight: 560,
      parent: parentWindow && !parentWindow.isDestroyed()
        ? parentWindow
        : undefined,
      title: `${gallery.tag} · TAG 图片`,
      backgroundColor: '#eaf0f7',
      webPreferences: {
        preload: path.join(__dirname, 'tag-gallery-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    tagGalleryWindows.add(galleryWindow);
    galleryWindow.once('closed', () => tagGalleryWindows.delete(galleryWindow));
    galleryWindow.webContents.once('did-finish-load', () => {
      if (!galleryWindow.isDestroyed()) {
        galleryWindow.webContents.send('tag-gallery:data', gallery);
      }
    });
    await galleryWindow.loadFile(path.join(
      __dirname,
      'renderer',
      'tag-gallery.html',
    ));
    return { imageCount: gallery.imageCount };
  });
  ipcMain.handle('images:similar', (event, input) => (
    scanSimilarImages(input, settingsStore.getRuntimeSettings(), repoRoot, {
      onProgress: (progress) => {
        event.sender.send('images:similar-progress', {
          scanId: input?.scanId ?? null,
          ...progress,
        });
      },
    })
  ));
  ipcMain.handle('images:file-action', (_event, input) => (
    handleImageFileAction(input, {
      clipboard,
      dialog,
      parentWindow: mainWindow,
      shell,
    })
  ));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 980,
    minHeight: 680,
    title: 'Pixiv Crawler',
    backgroundColor: '#eef3f9',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  settingsStore = createSettingsStore({
    filePath: path.join(app.getPath('userData'), 'settings.json'),
    crypto: safeStorage,
    defaultMetadataDb: path.join(
      app.getPath('userData'),
      'pixiv-metadata.sqlite3',
    ),
    defaultPythonCommand: resolvePythonCommand(),
  });
  taskManager = createTaskManager({
    startProcess: startPythonProcess,
    stopProcessTree,
    onChange: sendTasks,
  });
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', async (event) => {
  if (allowQuit || !taskManager) {
    return;
  }
  event.preventDefault();
  await taskManager.shutdown();
  allowQuit = true;
  app.quit();
});
