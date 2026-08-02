const { contextBridge, ipcRenderer } = require('electron');


contextBridge.exposeInMainWorld('tagGallery', {
  handleImageFileAction: (input) => (
    ipcRenderer.invoke('images:file-action', input)
  ),
  onData: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.once('tag-gallery:data', listener);
  },
});
