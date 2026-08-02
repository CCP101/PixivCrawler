const { contextBridge, ipcRenderer } = require('electron');


contextBridge.exposeInMainWorld('pixivGui', {
  loadSettings: () => ipcRenderer.invoke('settings:load'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  selectDirectory: (currentPath) => (
    ipcRenderer.invoke('dialog:select-directory', currentPath)
  ),
  listTasks: () => ipcRenderer.invoke('tasks:list'),
  createTask: (task) => ipcRenderer.invoke('tasks:create', task),
  cancelTask: (taskId) => ipcRenderer.invoke('tasks:cancel', taskId),
  stopTask: (taskId) => ipcRenderer.invoke('tasks:stop', taskId),
  removeTask: (taskId) => ipcRenderer.invoke('tasks:remove', taskId),
  loadTagStats: (sourceDirectory) => (
    ipcRenderer.invoke('tags:stats', sourceDirectory)
  ),
  openTagGallery: (input) => ipcRenderer.invoke('tags:open-gallery', input),
  scanSimilarImages: (input) => ipcRenderer.invoke('images:similar', input),
  handleImageFileAction: (input) => (
    ipcRenderer.invoke('images:file-action', input)
  ),
  onTasksChanged: (callback) => {
    const listener = (_event, tasks) => callback(tasks);
    ipcRenderer.on('tasks:changed', listener);
    return () => ipcRenderer.removeListener('tasks:changed', listener);
  },
  onSimilarImagesProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('images:similar-progress', listener);
    return () => ipcRenderer.removeListener('images:similar-progress', listener);
  },
});
