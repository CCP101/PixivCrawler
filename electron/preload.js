const { contextBridge, ipcRenderer } = require('electron');


contextBridge.exposeInMainWorld('pixivGui', {
  loadSettings: () => ipcRenderer.invoke('settings:load'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  selectDirectory: () => ipcRenderer.invoke('dialog:select-directory'),
  listTasks: () => ipcRenderer.invoke('tasks:list'),
  createTask: (task) => ipcRenderer.invoke('tasks:create', task),
  cancelTask: (taskId) => ipcRenderer.invoke('tasks:cancel', taskId),
  stopTask: (taskId) => ipcRenderer.invoke('tasks:stop', taskId),
  removeTask: (taskId) => ipcRenderer.invoke('tasks:remove', taskId),
  loadTagStats: (sourceDirectory) => (
    ipcRenderer.invoke('tags:stats', sourceDirectory)
  ),
  onTasksChanged: (callback) => {
    const listener = (_event, tasks) => callback(tasks);
    ipcRenderer.on('tasks:changed', listener);
    return () => ipcRenderer.removeListener('tasks:changed', listener);
  },
});
