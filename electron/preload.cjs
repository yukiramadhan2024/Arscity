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
  openSavesFolder: () => ipcRenderer.invoke('desktop:open-saves-folder'),
  openModsFolder: () => ipcRenderer.invoke('desktop:open-mods-folder'),
  openScreenshotsFolder: () => ipcRenderer.invoke('desktop:open-screenshots-folder'),

  saveScreenshot: (dataUrl, options) =>
    ipcRenderer.invoke('desktop:save-screenshot', {
      dataUrl: String(dataUrl || ''),
      prefix: options && options.prefix ? String(options.prefix) : 'Arscity',
      openInExplorer: Boolean(options && options.openInExplorer),
    }),

  listNativeSaves: () => ipcRenderer.invoke('desktop:list-saves'),
  saveNativeCity: (id, name, jsonString) =>
    ipcRenderer.invoke('desktop:save-city', { id, name, jsonString }),
  loadNativeCity: (id) => ipcRenderer.invoke('desktop:load-city', id),
  deleteNativeCity: (id) => ipcRenderer.invoke('desktop:delete-city', id),

  listModGlbs: () => ipcRenderer.invoke('desktop:list-mod-glbs'),
  readModGlb: (relativePath) => ipcRenderer.invoke('desktop:read-mod-glb', relativePath),
  onModsChanged: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('desktop:mods-changed', handler);
    return () => {
      ipcRenderer.removeListener('desktop:mods-changed', handler);
    };
  },

  quitApp: () => ipcRenderer.invoke('desktop:quit-app'),
});
