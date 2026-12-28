'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('arscityDesktop', {
  isDesktop: true,
  platform: process.platform,
  arch: process.arch,
  versions: {
    electron: process.versions.electron || '',
    chrome: process.versions.chrome || '',
    node: process.versions.node || '',
  },

  getInfo: () => ipcRenderer.invoke('desktop:get-info'),
  getFullscreen: () => ipcRenderer.invoke('desktop:get-fullscreen'),
  setFullscreen: (enabled) => ipcRenderer.invoke('desktop:set-fullscreen', Boolean(enabled)),
  toggleFullscreen: () => ipcRenderer.invoke('desktop:toggle-fullscreen'),
  onFullscreenChanged: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, isFs) => callback(Boolean(isFs));
    ipcRenderer.on('desktop:fullscreen-changed', handler);
    return () => {
      ipcRenderer.removeListener('desktop:fullscreen-changed', handler);
    };
  },

  getFpsCap: () => ipcRenderer.invoke('desktop:get-fps-cap'),
  setFpsCap: (cap) => ipcRenderer.invoke('desktop:set-fps-cap', Number(cap)),

  getPaths: () => ipcRenderer.invoke('desktop:get-paths'),
  openProjectFolder: () => ipcRenderer.invoke('desktop:open-project-folder'),
  openModsFolder: () => ipcRenderer.invoke('desktop:open-mods-folder'),

  listNativeSaves: () => ipcRenderer.invoke('desktop:list-saves'),
  saveNativeCity: (id, name, jsonString) =>
    ipcRenderer.invoke('desktop:save-city', { id, name, jsonString }),
  loadNativeCity: (id) => ipcRenderer.invoke('desktop:load-city', id),
  deleteNativeCity: (id) => ipcRenderer.invoke('desktop:delete-city', id),

  listModGlbs: () => ipcRenderer.invoke('desktop:list-mod-glbs'),
  readModGlb: (relativePath) => ipcRenderer.invoke('desktop:read-mod-glb', relativePath),
});
